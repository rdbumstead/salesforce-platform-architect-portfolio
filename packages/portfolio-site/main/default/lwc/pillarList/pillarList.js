/**
 * @description       : The home page's "Six pillars, one tour" list, between the case studies and
 *                      the career line. One row for each live pillar from c/pillarData, in tour
 *                      order. A row has its page name, its one line summary and the minutes its
 *                      tour stop asks for, and no letter. Each row is one link to that pillar's
 *                      page. A tour stop that is not a pillar, GlassOps, is joined to the card of
 *                      the pillar the rail joins it to (RAIL_SUB_PILLS), as its own link under the
 *                      pillar's link, so the list counts the same pillars the heading names. The
 *                      count word in the heading and the intro comes from the live pillars, so it
 *                      cannot drift when a pillar is marked in progress. A pillar in progress is
 *                      left out, so every link goes to a page that is live. Under the list a
 *                      secondary button starts the tour (c/tourBar startTour) and goes to its
 *                      first stop as a plain link, the same as the hero's button. If the tour
 *                      cannot start the link still opens that page.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @trailhead         : https://www.salesforce.com/trailblazer/rbumstead
 * @Created           : 12/07/2026
 **/
import { LightningElement } from "lwc";
import {
  LIVE_PILLARS,
  TOUR_STOPS,
  TOUR_MINUTES,
  RAIL_SUB_PILLS
} from "c/pillarData";
import { startTour, firstStopHref } from "c/tourBar";
import { onSectionJump, revealSection } from "c/sectionJump";

const NUMBER_WORDS = [
  "zero",
  "one",
  "two",
  "three",
  "four",
  "five",
  "six",
  "seven",
  "eight",
  "nine",
  "ten"
];

/**
 * A count as a word, "six" for 6, or as digits past ten.
 * @param {number} count the count
 * @returns {string} the word
 */
export function countWord(count) {
  return NUMBER_WORDS[count] || String(count);
}

const PILLAR_COUNT = countWord(LIVE_PILLARS.length);

export const HEADING = `${PILLAR_COUNT.charAt(0).toUpperCase()}${PILLAR_COUNT.slice(1)} pillars, one tour`;

/** The small label over a joined stop, which is always the tour's last stop today. */
export const SUB_LEAD = "Last stop";

/**
 * Builds the rows: one per live pillar, each with the tour stops the rail joins to it. A stop
 * that is not a pillar and has no parent pillar gets a row of its own at the end.
 * @returns {Array<object>} the rows
 */
function buildRows() {
  const pillarKeys = new Set(LIVE_PILLARS.map((pillar) => pillar.key));
  const extras = TOUR_STOPS.filter((stop) => !pillarKeys.has(stop.key));
  const parentOf = (stop) =>
    RAIL_SUB_PILLS.find(
      (sub) => sub.key === stop.key && pillarKeys.has(sub.parent)
    )?.parent;
  const toRow = (stop) => ({
    key: stop.key,
    name: stop.pageLabel,
    summary: stop.summary,
    href: stop.href,
    minutesText: `${stop.tourMinutes} min`
  });
  const rows = LIVE_PILLARS.map((pillar) => ({
    ...toRow(pillar),
    subs: extras
      .filter((stop) => parentOf(stop) === pillar.key)
      .map((stop) => ({ ...toRow(stop), lead: SUB_LEAD }))
  }));
  extras
    .filter((stop) => !parentOf(stop))
    .forEach((stop) => rows.push({ ...toRow(stop), subs: [] }));
  return rows.map((row) => ({ ...row, hasSubs: row.subs.length > 0 }));
}

export default class PillarList extends LightningElement {
  heading = HEADING;
  intro = `The tour visits all ${PILLAR_COUNT} pillars, then GlassOps, the release tool this site deploys with, with one small task at each stop.`;
  tourHref = firstStopHref();
  tourLabel = `Take the ${TOUR_MINUTES} minute tour`;
  items = buildRows();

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
  }

  // Starts the tour. The link's own address, the first stop, is then followed.
  handleTourClick() {
    startTour();
  }
}
