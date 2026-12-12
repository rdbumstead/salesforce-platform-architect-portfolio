/**
 * @description       : The home page's "Six pillars, one tour" list, between the case studies and
 *                      the career line. One row for each stop of the tour from c/pillarData, in
 *                      tour order: the six live pillars, then GlassOps. A row has its page name,
 *                      its one line summary and the minutes its tour stop asks for, and no letter,
 *                      because the letters show only in the header menu. Each row is one link to that pillar's page. A
 *                      pillar marked in progress is left out, so every link goes to a page that
 *                      is live. Under the list a secondary button starts the tour (c/tourBar
 *                      startTour) and goes to its first stop as a plain link, the same as the
 *                      hero's button. If the tour cannot start the link still opens that page.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @trailhead         : https://www.salesforce.com/trailblazer/rbumstead
 * @Created           : 12/07/2026
 **/
import { LightningElement } from "lwc";
import { TOUR_STOPS, TOUR_MINUTES } from "c/pillarData";
import { startTour, firstStopHref } from "c/tourBar";
import { onSectionJump, revealSection } from "c/sectionJump";

export const HEADING = "Six pillars, one tour";

export default class PillarList extends LightningElement {
  heading = HEADING;
  intro =
    "Each pillar is a page that shows one part of the job working in my org, from the data model to the release gate. The tour visits all six, then GlassOps, the release tool this site deploys with, with one small task at each stop.";
  tourHref = firstStopHref();
  tourLabel = `Take the ${TOUR_MINUTES} minute tour`;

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

  get items() {
    return TOUR_STOPS.map((stop) => ({
      key: stop.key,
      name: stop.pageLabel,
      summary: stop.summary,
      href: stop.href,
      minutesText: `${stop.tourMinutes} min`
    }));
  }

  // Starts the tour. The link's own address, the first stop, is then followed.
  handleTourClick() {
    startTour();
  }
}
