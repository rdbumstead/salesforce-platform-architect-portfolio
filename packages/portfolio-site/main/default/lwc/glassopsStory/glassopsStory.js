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
 *                      the page says so. The copy lives in the template and is mine to edit before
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
import { IS_STATIC } from "c/siteHost";

export const REPO_URL = "https://github.com/glassops-platform/glassops";
export const DOCS_URL = "https://glassops-platform.github.io/glassops/";
export const MARKETPLACE_URL =
  "https://github.com/marketplace/actions/glassops-cli";
export const RELEASES_URL = `${REPO_URL}/releases`;
/** The passage on the Governance page that says how to check a permit with cosign. */
export const PERMIT_CHECK_HASH = "#check-a-permit";

/** The chain from plan to report, in order. The gate is the step that decides. */
export const STEPS = Object.freeze([
  {
    key: "plan",
    name: "Plan",
    text: "Works out what changed",
    record: "plan"
  },
  {
    key: "validate",
    name: "Validate",
    text: "Runs the tests, check only, against production",
    record: "validation id"
  },
  {
    key: "gate",
    name: "Gate",
    text: "Runs the policy rules and signs an allow or a deny",
    record: "signed permit"
  },
  {
    key: "deploy",
    name: "Deploy",
    text: "Refuses any org without a valid permit for this change",
    record: "quick deploy"
  },
  {
    key: "verify",
    name: "Verify",
    text: "Reads the org back and compares it with the plan",
    record: "read back"
  },
  {
    key: "report",
    name: "Report",
    text: "Writes the run summary, and the evidence is published",
    record: "evidence"
  }
]);

/** The figures that come from the copy and do not change. */
export const FIXED_STATS = Object.freeze([
  {
    key: "shadow",
    value: "0",
    label: "disagreements in 23 shadow runs beside the old pipeline"
  },
  {
    key: "days",
    value: "24",
    label: "days from the design decision to production"
  }
]);

const GATE_KEY = "gate";

/**
 * A whole count of zero or more as text, or null for anything else. Written as plain digits, as
 * the Governance page writes its counts.
 * @param {*} value the count read
 * @returns {string|null} the count, or null
 */
export function countText(value) {
  return Number.isInteger(value) && value >= 0 ? String(value) : null;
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
      label: "governed deploys, each with my approval"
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
        label: "drills denied on purpose, each a signed deny"
      });
    }
  }
  return tiles;
}

/**
 * The line under the tiles: the tests and coverage of the validation behind the last governed
 * deploy when the read carries them, and on the static site that the figures are as of the last
 * build. Coverage is rounded to one place, as on the Governance page.
 * @param {object} evidence the getGovernanceEvidence result
 * @param {boolean} isStatic true on the static site
 * @returns {string|null} the line, or null when there is nothing live to say
 */
export function liveNoteText(evidence, isStatic) {
  if (liveStats(evidence).length === 0) {
    return null;
  }
  const parts = [];
  const last = lastTestedDeploy(
    Array.isArray(evidence.runs) ? evidence.runs : []
  );
  if (last) {
    let line = `The validation behind the last governed deploy ran ${countText(last.validateTestsRun)} tests with ${countText(last.validateTestsFailed)} failed`;
    const coverage = last.validateCoverage;
    if (
      typeof coverage === "number" &&
      Number.isFinite(coverage) &&
      coverage >= 0 &&
      coverage <= 100
    ) {
      line += `, at ${Math.round(coverage * 10) / 10}% org coverage`;
    }
    parts.push(`${line}.`);
  }
  if (isStatic) {
    parts.push("Read from my governance record when this site was last built.");
  }
  return parts.length ? parts.join(" ") : null;
}

export default class GlassopsStory extends LightningElement {
  evidence;

  @wire(getGovernanceEvidence)
  wiredEvidence({ data, error }) {
    this.evidence = data && !error ? data : undefined;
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

  get governanceUrl() {
    return `${basePath || ""}/governance`;
  }

  get permitCheckUrl() {
    return `${this.governanceUrl}${PERMIT_CHECK_HASH}`;
  }

  get steps() {
    return STEPS.map((step, index) => ({
      ...step,
      label:
        step.key === GATE_KEY ? `${index + 1} · the decision` : `${index + 1}`,
      className: step.key === GATE_KEY ? "step step-gate" : "step"
    }));
  }

  get stats() {
    return [...liveStats(this.evidence), ...FIXED_STATS];
  }

  get liveNote() {
    return liveNoteText(this.evidence, IS_STATIC);
  }
}
