/**
 * @description       : The picture at the top of each home page case study card, by the
 *                      Card_Figure__c key on the project's record. Three kinds: bars (scores),
 *                      steps (a lifecycle) and ranges (before and after on one scale). Every
 *                      figure has a source. The scores are the weighted totals of the decision
 *                      matrix records. The lifecycle is the one in the K-12 project's published
 *                      decision record. The load times are the lab medians in ADR-041.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @trailhead         : https://www.salesforce.com/trailblazer/rbumstead
 * @Created           : 12/16/2026
 **/

/** The highest total an option can reach in the decision matrix. */
const MATRIX_MAX = 330;

/** The end of the load time scale, in seconds. */
const SCALE_END = 12;

const share = (value, whole) => `${((value / whole) * 100).toFixed(2)}%`;

// The scale a bar is drawn at. fillOnView of c/revealOnScroll starts it at 0 and brings it back.
const FULL = "--s: 1";

function bars() {
  const scores = [
    ["NPSP and PMM", 268],
    ["Nonprofit Cloud", 260],
    ["Education Cloud", 152]
  ];
  return {
    isBars: true,
    label: `Weighted scores out of ${MATRIX_MAX}. ${scores
      .map(([name, score]) => `${name} ${score}`)
      .join(", ")}.`,
    items: scores.map(([name, score], index) => ({
      key: name,
      name,
      score,
      cls: index === 0 ? "fill fill-strong" : "fill",
      style: `width: ${share(score, MATRIX_MAX)}; ${FULL}`
    }))
  };
}

function steps() {
  const stages = [
    "Inquiry",
    "Prospect",
    "Applicant",
    "Submitted",
    "Under review",
    "Decision",
    "Enrolled"
  ];
  return {
    isSteps: true,
    label: `Admissions lifecycle: ${stages.join(", ")}.`,
    items: stages.map((name, index) => ({
      key: name,
      name,
      cls: index === stages.length - 1 ? "stage stage-last" : "stage"
    }))
  };
}

function ranges() {
  const runs = [
    ["Experience Cloud", 7.57, 10.62],
    ["Cloudflare Pages", 2.22, 2.92]
  ];
  return {
    isRanges: true,
    label: `Mobile load time in lab tests. ${runs
      .map(([name, from, to]) => `${name} ${from} to ${to} seconds`)
      .join(". ")}.`,
    items: runs.map(([name, from, to], index) => ({
      key: name,
      name,
      text: `${from} to ${to} s`,
      cls: index === 1 ? "fill fill-strong" : "fill",
      style: `inset-inline-start: ${share(from, SCALE_END)}; width: ${share(to - from, SCALE_END)}; ${FULL}`
    })),
    scale: [0, SCALE_END / 2, SCALE_END].map((at) => `${at} s`)
  };
}

const ART = {
  "literacy-platform": bars,
  "k12-admissions": steps,
  "cloudflare-move": ranges
};

/**
 * The picture for a figure key, or null for a key with none.
 * @param {*} key a Card_Figure__c value
 * @returns {object|null} its kind flag, its label for assistive technology and its items
 */
export function artFor(key) {
  const name = typeof key === "string" ? key.trim() : "";
  return Object.prototype.hasOwnProperty.call(ART, name) ? ART[name]() : null;
}
