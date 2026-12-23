/**
 * @description       : The home page's "Six pillars, one tour" list, between the case studies and
 *                      the career line. One row for each live pillar from c/pillarData, in tour
 *                      order. A row has its page name, its one line summary and the minutes its
 *                      tour stop asks for, and no letter. Each row is one link to that pillar's
 *                      page. The tour also stops at GlassOps, which is a product and not a pillar, so
 *                      the intro names it and the list leaves it out. The intro starts with what a
 *                      pillar is (PILLAR_DEFINITION), the words the header menu uses. The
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
import { LIVE_PILLARS, TOUR_MINUTES, PILLAR_DEFINITION } from "c/pillarData";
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

/** One row per live pillar, in tour order. */
const ROWS = LIVE_PILLARS.map((pillar) => ({
  key: pillar.key,
  name: pillar.pageLabel,
  summary: pillar.summary,
  href: pillar.href,
  minutesText: `${pillar.tourMinutes} min`
}));

export default class PillarList extends LightningElement {
  heading = HEADING;
  intro = `${PILLAR_DEFINITION} The tour visits all ${PILLAR_COUNT} pillars, then GlassOps, the release tool this site deploys with, with one small task at each stop.`;
  tourHref = firstStopHref();
  tourLabel = `Take the ${TOUR_MINUTES} minute tour`;
  items = ROWS;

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
