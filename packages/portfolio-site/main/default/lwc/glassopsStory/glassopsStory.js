/**
 * @description       : The GlassOps story page: why I built a release pipeline of my own, the
 *                      calls I made and what has happened since. It opens with the code and docs
 *                      as buttons, a link to the Marketplace listing and the six step chain from
 *                      plan to report, then keeps the Context, Decision and Outcome format of the
 *                      other story pages. The Outcome draws number tiles. Two are fixed figures
 *                      from the copy. Two more, the governed deploy total and the drills the gate
 *                      denied, are read live
 *                      through GovernanceController.getGovernanceEvidence, the same read the
 *                      Governance page uses, along with the tests and coverage of the last
 *                      governed deploy when the read carries them. A read that fails or carries
 *                      nothing usable draws no live tile and no zero, so the fixed figures stand
 *                      alone. On the static site the live figures are as of the last build, and
 *                      the page says so. Each of the six chain steps is a button with
 *                      aria-expanded. Its panel follows it in the markup and says what the step
 *                      checks, the record it hands on and the real value from the latest governed
 *                      deploy, with a link to that deploy's evidence file. One panel is open at a
 *                      time, and a closed panel is hidden until found. The Go paragraph and the
 *                      last two Outcome bullets sit in native details. A section is marked
 *                      data-section so the page's contents list can jump to it. The code, docs,
 *                      Marketplace and governance links live in the page's case header. The copy lives in the template and is mine to edit before
 *                      release. It names no client and no employer, and no org or deploy id.
 *                      Alternatives considered and Related decisions are drawn below it by
 *                      c/storyDecisions.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @trailhead         : https://www.salesforce.com/trailblazer/rbumstead
 * @Created           : 11/20/2026
 **/
import { LightningElement, wire } from "lwc";
import basePath from "@salesforce/community/basePath";
import getGovernanceEvidence from "@salesforce/apex/GovernanceController.getGovernanceEvidence";
import getBuildCounts from "@salesforce/apex/ProjectCardController.getBuildCounts";
import { IS_STATIC } from "c/siteHost";
import { onSectionJump, revealSection } from "c/sectionJump";
import { onShowMe, revealAnchor } from "c/tourShowMe";
import { shortSha } from "c/smartChecklist";
import { readFacts } from "c/productFacts";
import {
  EVIDENCE_RELEASE_URL,
  commitUrl,
  coverageText,
  evidenceUrl,
  homeDiffersText,
  safeRunUrl,
  testsText
} from "c/governanceEvidence";
import {
  GOVERNED_OUTCOME_TEMPLATE,
  PERMIT_CHECKS_TEMPLATE,
  TOOL_SIZE_TEMPLATE,
  governedFigure,
  outcomeText,
  toolFigures
} from "c/outcomeFigures";
import { productView } from "c/productData";

// The approved line, drawn whenever the governed total cannot be read.
export const GOVERNED_OUTCOME_BASE =
  "Each governed deploy waits for my approval, and the record that the change was allowed is a signed permit that names the commit, not a CI log, a chat thread or somebody's memory.";

// The approved lines, drawn whenever the tool counts cannot be read. They carry no number.
export const PERMIT_CHECKS_BASE =
  "The checks that feed every deploy permit run from the org Id guard to a passed validation, and the permit records each one.";
export const TOOL_SIZE_BASE =
  "The tool is written in Go and ships with its own tests.";

// The gate panel opens with this and adds the permit checks line, which the build reads.
export const GATE_CHECKS_LEAD = "The policy rules.";

export const REPO_URL = "https://github.com/glassops-platform/glassops";
export const DOCS_URL = "https://glassops-platform.github.io/glassops/";
export const MARKETPLACE_URL =
  "https://github.com/marketplace/actions/glassops-cli";
export const RELEASES_URL = `${REPO_URL}/releases`;
/** The passage on the Governance page that says how to check a permit with cosign. */
export const PERMIT_CHECK_HASH = "#check-a-permit";

/**
 * The chain from plan to report, in order. The gate is the step that decides. A step's answers
 * names the question from the Context section it settles for the business, where it settles one.
 */
export const STEPS = Object.freeze([
  {
    key: "plan",
    name: "Plan",
    text: "Works out what changed",
    record: "plan",
    checks:
      "Which components this commit changes, so every later step works from the same list.",
    hands:
      "The plan. The gate checks it and the deploy applies exactly that plan and nothing else."
  },
  {
    key: "validate",
    name: "Validate",
    text: "Runs the tests, check only, against production",
    record: "validation id",
    checks:
      "That the tests pass in a check only run against production, with the coverage the policy asks for.",
    hands:
      "The validation id. The gate binds it into the permit, so the deploy ships the change that was tested.",
    answers: "Was it tested against the org it went to?"
  },
  {
    key: "gate",
    name: "Gate",
    text: "Runs the policy rules and signs an allow or a deny",
    record: "signed permit",
    checks:
      "The policy rules. The checks that feed every deploy permit run from the org Id guard to a passed validation, and the permit records each one.",
    hands:
      "A signed permit or a signed deny. The permit names the target org, the commit, the plan and the config.",
    answers: "Was this the change that was reviewed?"
  },
  {
    key: "deploy",
    name: "Deploy",
    text: "Refuses any org without a valid permit for this change",
    record: "quick deploy",
    checks:
      "That a valid permit exists for this exact change and this org. Without one it stops.",
    hands:
      "The quick deploy of the validated change, run after my approval in a protected environment.",
    answers: "Who approved it?"
  },
  {
    key: "verify",
    name: "Verify",
    text: "Reads the org back and compares it with the plan",
    record: "read back",
    checks:
      "What the org holds after the deploy, read back and compared with the plan.",
    hands: "The read back result, kept as a file for the run.",
    answers: "Did the org end up holding what we meant to ship?"
  },
  {
    key: "report",
    name: "Report",
    text: "Writes the run summary, and the evidence is published",
    record: "evidence",
    checks:
      "That every earlier step left its record, so the summary has nothing missing.",
    hands:
      "The run summary, and the evidence files published to a public release."
  }
]);

/** The figures that come from the copy and do not change. */
export const FIXED_STATS = Object.freeze([
  {
    key: "shadow",
    value: "0",
    label:
      "disagreements in 23 shadow runs, where GlassOps checked the same pull requests beside the old pipeline without deploying"
  },
  {
    key: "days",
    value: "24",
    label: "days from the design decision to production"
  }
]);

const GATE_KEY = "gate";

/**
 * The newest governed deploy in the read, or null. Its date decides, and a read in order wins
 * a tie.
 * @param {Array} runs the evidence runs
 * @returns {object|null} the run
 */
export function latestDeploy(runs) {
  const deploys = (Array.isArray(runs) ? runs : []).filter(
    (run) => run && run.workflow === "deploy"
  );
  if (deploys.length === 0) {
    return null;
  }
  const when = (run) => Date.parse(run.completedAt) || 0;
  return deploys.reduce((best, run) => {
    return when(run) > when(best) ? run : best;
  });
}

function fileLink(runId, part, label) {
  const href = evidenceUrl(runId, part);
  return href ? { key: `file-${part}`, label, href } : null;
}

/**
 * What a step's panel says about the latest governed deploy, drawn only from what the read
 * carries. A figure the read does not carry is left out, and the file that holds it is linked.
 * @param {string} key the step key
 * @param {object|null} run the latest governed deploy
 * @returns {object} { text, links, hasLinks }
 */
export function latestValue(key, run) {
  if (!run) {
    return {
      text: "No governed deploy could be read just now.",
      links: [],
      hasLinks: false
    };
  }
  const links = [];
  let value = "";
  const sha = shortSha(typeof run.commitSha === "string" ? run.commitSha : "");
  if (key === "plan") {
    value = sha ? `Commit ${sha}.` : "The commit is not recorded.";
    const href = commitUrl(run.commitSha);
    if (href) {
      links.push({ key: "commit", label: `Open commit ${sha}`, href });
    }
  } else if (key === "validate") {
    const parts = [
      testsText(run.validateTestsRun, run.validateTestsFailed),
      coverageText(run.validateCoverage)
    ].filter(Boolean);
    value = parts.length
      ? `${parts.join(", ")}.`
      : "The figures are in the validation result.";
    links.push(fileLink(run.runId, "validate", "Open the validation result"));
  } else if (key === "gate") {
    const checks = Array.isArray(run.checks)
      ? run.checks.filter((check) => check && check.rule && check.outcome)
      : [];
    const passed = checks.filter(
      (check) =>
        check.outcome === "pass" || check.outcome === "satisfied_by_approval"
    ).length;
    value = run.permitId
      ? `Permit ${run.permitId}.`
      : "No permit id is recorded.";
    if (checks.length) {
      value += ` ${passed} of ${checks.length} checks passed or were approved.`;
    }
    links.push(fileLink(run.runId, "permit", "Open the permit"));
    links.push(fileLink(run.runId, "gate", "Open the gate checks"));
  } else if (key === "deploy") {
    const status = typeof run.status === "string" ? run.status.trim() : "";
    const approver =
      typeof run.approver === "string" ? run.approver.trim() : "";
    value = `Run ${run.runId || "not recorded"}, ${status || "status not recorded"}, approver ${approver || "not recorded"}.`;
    const href = safeRunUrl(run.runUrl);
    if (href) {
      links.push({ key: "run", label: "Open the run", href });
    }
  } else if (key === "verify") {
    value = "The read back result is in the verify result file.";
    links.push(fileLink(run.runId, "verify", "Open the verify result"));
  } else if (key === "report") {
    value = "The files for this run are on the evidence release.";
    links.push({
      key: "release",
      label: "Open the evidence release",
      href: EVIDENCE_RELEASE_URL
    });
  }
  const kept = links.filter(Boolean);
  return { text: value, links: kept, hasLinks: kept.length > 0 };
}

/**
 * A whole count of zero or more as text with a thousands separator, or null for anything else,
 * as the Governance page writes its counts.
 * @param {*} value the count read
 * @returns {string|null} the count, or null
 */
export function countText(value) {
  return Number.isInteger(value) && value >= 0
    ? value.toLocaleString("en-US")
    : null;
}

const FINAL_VERSION = /^v\d{1,4}\.\d{1,4}\.\d{1,4}$/;
const PIN_REST =
  "which also runs the site's Apex tests after each deploy and packs each run's evidence.";

/**
 * The final GlassOps release this site's deploy pins, from the build's read of the deploy
 * workflow, or null. The Salesforce site has no read, and a prerelease pin has no final
 * version, so both get null.
 * @param {object|null} facts the release facts, as c/productFacts gives them
 * @returns {string|null} the version, such as v1.7.1
 */
export function pinnedVersion(facts = readFacts()) {
  const tag = facts?.products?.glassops?.deployTag;
  return typeof tag === "string" && FINAL_VERSION.test(tag) ? tag : null;
}

/**
 * The releases line's sentence about the pin. It names the version only when the build read
 * one, so the page never states a release the deploy no longer runs.
 * @param {string|null} version the pinned version, or null
 * @returns {string} the sentence
 */
export function pinSentence(version) {
  return version
    ? `This site is pinned to ${version}, ${PIN_REST}`
    : `This site pins one release by its digest, ${PIN_REST}`;
}

/**
 * The newest release, how many final releases there are and when GitHub was read, in one line.
 * @returns {string} the line, or an empty string when the build has no release facts
 */
export function releaseFacts() {
  const view = productView("glassops");
  if (!view || !view.hasFacts) {
    return "";
  }
  const value = (key) => view.rows.find((row) => row.key === key).value;
  const count = value("count");
  return `The latest release is ${value("version")}, released ${value("date")}, and there ${count === "1" ? "is 1 final release" : `are ${count} final releases`} so far. ${view.basis}`;
}

/**
 * The newest governed deploy whose read carries the tests of its validation, or null. Those
 * figures come only from the public validation file, so the Salesforce site, whose read carries
 * none, gets null.
 * @param {Array} runs the evidence runs
 * @returns {object|null} the run
 */
export function lastTestedDeploy(runs) {
  const tested = runs.filter(
    (run) =>
      run &&
      run.workflow === "deploy" &&
      countText(run.validateTestsRun) !== null &&
      countText(run.validateTestsFailed) !== null &&
      run.validateTestsRun > 0
  );
  tested.sort(
    (a, b) =>
      (Date.parse(b.completedAt) || 0) - (Date.parse(a.completedAt) || 0)
  );
  return tested.length ? tested[0] : null;
}

/**
 * The live tiles from one evidence read: the governed total and the drills the gate denied.
 * A figure that cannot be read draws no tile.
 * @param {object} evidence the getGovernanceEvidence result
 * @returns {Array} the tiles
 */
export function liveStats(evidence) {
  if (!evidence || typeof evidence !== "object") {
    return [];
  }
  const tiles = [];
  const total = countText(evidence.governedTotal);
  if (total !== null) {
    tiles.push({
      key: "governed",
      value: total,
      label:
        "governed deploys through GlassOps since November 18, 2026, each with my approval"
    });
  }
  if (Array.isArray(evidence.runs)) {
    const drills = evidence.runs.filter(
      (run) => run && run.workflow === "drill"
    ).length;
    if (drills > 0) {
      tiles.push({
        key: "drills",
        value: countText(drills),
        label:
          "drills denied on purpose, test changes made to fail, each a signed deny"
      });
    }
  }
  return tiles;
}

/**
 * A clause naming the day a run completed, such as ", on December 11, 2026,", or nothing when
 * the date cannot be read.
 * @param {string} value the completed timestamp
 * @returns {string} the clause
 */
function dateClause(value) {
  const when = new Date(value);
  if (!value || Number.isNaN(when.getTime())) {
    return "";
  }
  const day = when.toLocaleDateString("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "UTC"
  });
  return `, on ${day},`;
}

/**
 * The line under the tiles: the tests and coverage of the validation behind the last governed
 * deploy when the read carries them, and on the static site that the figures are as of the last
 * build. Coverage is written to one decimal place, as on the Governance page. The sentence on
 * why the home page shows other figures is added only when the home figures are known and its
 * tests or coverage differ from the validation's (homeDiffersText, shared with Governance).
 * @param {object} evidence the getGovernanceEvidence result
 * @param {boolean} isStatic true on the static site
 * @param {{apexPassed: number, coverage: number}} [home] the figures the home page shows, when known
 * @returns {string|null} the line, or null when there is nothing live to say
 */
export function liveNoteText(evidence, isStatic, home) {
  if (liveStats(evidence).length === 0) {
    return null;
  }
  const parts = [];
  const last = lastTestedDeploy(
    Array.isArray(evidence.runs) ? evidence.runs : []
  );
  if (last) {
    let line = `The one validation I ran before the last governed deploy${dateClause(last.completedAt)} counted ${countText(last.validateTestsRun)} tests with ${countText(last.validateTestsFailed)} failed`;
    const coverage = last.validateCoverage;
    if (
      typeof coverage === "number" &&
      Number.isFinite(coverage) &&
      coverage >= 0 &&
      coverage <= 100
    ) {
      line += `, at ${coverage.toFixed(1)}% org coverage`;
    }
    const differs = homeDiffersText(last, home);
    parts.push(differs ? `${line}. ${differs}` : `${line}.`);
  }
  if (isStatic) {
    parts.push("Read from my governance record when this site was last built.");
  }
  return parts.length ? parts.join(" ") : null;
}

export default class GlassopsStory extends LightningElement {
  evidence;
  openKey = "";
  _offSectionJump;
  _offShowMe;

  connectedCallback() {
    this._offSectionJump = onSectionJump((section) =>
      revealSection(this.template, section)
    );
    this._offShowMe = onShowMe("glassops", () => revealAnchor(this.template));
  }

  disconnectedCallback() {
    if (this._offShowMe) {
      this._offShowMe();
      this._offShowMe = undefined;
    }
    if (this._offSectionJump) {
      this._offSectionJump();
      this._offSectionJump = undefined;
    }
  }

  renderedCallback() {
    // A closed step panel is hidden until found. The attribute is set here because a template
    // binding can only write the boolean form.
    this.template
      .querySelectorAll('[data-id="step-panel"]')
      .forEach((panel) => {
        if (panel.dataset.key === this.openKey) {
          panel.removeAttribute("hidden");
        } else {
          panel.setAttribute("hidden", "until-found");
        }
      });
  }

  /** One panel is open at a time. A second press on the open step closes it. */
  handleStep(event) {
    const key = event.currentTarget.dataset.key;
    this.openKey = this.openKey === key ? "" : key;
  }

  /** A search that finds text inside a closed panel opens that panel. */
  handleBeforeMatch(event) {
    this.openKey = event.currentTarget.dataset.key;
  }

  @wire(getGovernanceEvidence)
  wiredEvidence({ data, error }) {
    this.evidence = data && !error ? data : undefined;
  }

  // The Apex tests and coverage the home page shows, from the same cacheable read the home hero
  // makes. They stay undefined until the read returns, and then the differ sentence is left out.
  homeCounts;
  @wire(getBuildCounts)
  wiredBuildCounts({ data }) {
    this.homeCounts =
      data && Number.isFinite(data.apexPassed)
        ? { apexPassed: data.apexPassed, coverage: data.coverage }
        : undefined;
  }

  get repoUrl() {
    return REPO_URL;
  }

  get docsUrl() {
    return DOCS_URL;
  }

  get marketplaceUrl() {
    return MARKETPLACE_URL;
  }

  get releasesUrl() {
    return RELEASES_URL;
  }

  get pinSentence() {
    return pinSentence(pinnedVersion());
  }

  get releaseFacts() {
    return releaseFacts();
  }

  get governanceUrl() {
    return `${basePath || ""}/governance`;
  }

  get permitCheckUrl() {
    return `${this.governanceUrl}${PERMIT_CHECK_HASH}`;
  }

  get permitChecks() {
    return outcomeText(
      PERMIT_CHECKS_BASE,
      PERMIT_CHECKS_TEMPLATE,
      toolFigures(readFacts())
    );
  }

  get toolSize() {
    return outcomeText(
      TOOL_SIZE_BASE,
      TOOL_SIZE_TEMPLATE,
      toolFigures(readFacts())
    );
  }

  get approvalOutcome() {
    return `Each governed deploy needs my approval in a protected environment and carries a signed permit. ${this.permitChecks}`;
  }

  get steps() {
    const run = latestDeploy(this.evidence && this.evidence.runs);
    return STEPS.map((step, index) => {
      const open = step.key === this.openKey;
      return {
        ...step,
        checks:
          step.key === GATE_KEY
            ? `${GATE_CHECKS_LEAD} ${this.permitChecks}`
            : step.checks,
        label:
          step.key === GATE_KEY
            ? `${index + 1} · the decision`
            : `${index + 1}`,
        className: step.key === GATE_KEY ? "step step-gate" : "step",
        tourAnchor: index === 0 ? "step" : null,
        expanded: open ? "true" : "false",
        panelClass: open ? "step-panel step-panel-open" : "step-panel",
        latest: latestValue(step.key, run)
      };
    });
  }

  get stats() {
    return [...liveStats(this.evidence), ...FIXED_STATS];
  }

  get governedOutcome() {
    return outcomeText(
      GOVERNED_OUTCOME_BASE,
      GOVERNED_OUTCOME_TEMPLATE,
      governedFigure(this.evidence)
    );
  }

  get liveNote() {
    return liveNoteText(this.evidence, IS_STATIC, this.homeCounts);
  }
}
