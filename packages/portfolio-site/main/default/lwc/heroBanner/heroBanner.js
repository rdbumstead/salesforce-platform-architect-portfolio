/**
 * @description       : Home page hero. On the left: the photo, the meta line (employer title and
 *                      location), the name as the page's h1, the title line, one value sentence,
 *                      a three line proof strip, two buttons and the tour link. On the right from
 *                      900px, and under the text below that, sits c/releasePanel with one change
 *                      GlassOps allowed and one it refused.
 *                      Name, meta line, location and photo are static, so they paint without
 *                      waiting on Apex. The title line and the value sentence come from
 *                      ResumeController.getHeader, which reads only my Contact. The title line
 *                      shows only when it is set. The value sentence falls back to VALUE_FALLBACK
 *                      when it is blank or the read fails.
 *                      The proof strip counts my active certifications from
 *                      ResumeController.getTimeline, the read the certifications section makes, so
 *                      the count follows the records when one retires. With no count that line is
 *                      left out.
 *                      "See the case studies" moves to that section and focuses its heading.
 *                      "Download resume" opens the resume page, which then makes the PDF.
 *                      The tour link starts the tour (c/tourBar) and goes to its first stop. If the
 *                      tour cannot start (storage is blocked) the link still opens that page.
 * @author           : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @trailhead         : https://www.salesforce.com/trailblazer/rbumstead
 * @Created           : 12/19/2025
 **/
import { LightningElement, wire } from "lwc";
import basePath from "@salesforce/community/basePath";
import getHeader from "@salesforce/apex/ResumeController.getHeader";
import getTimeline from "@salesforce/apex/ResumeController.getTimeline";
import HEADSHOT from "@salesforce/resourceUrl/Portfolio_Headshot";
import { TOUR_MINUTES } from "c/pillarData";
import { startTour, firstStopHref } from "c/tourBar";
import { jumpTo } from "c/sectionJump";

/** The value sentence shown when my Contact's own is blank or not yet read. */
export const VALUE_FALLBACK =
  "I lead Salesforce work from discovery into build, and create the release controls that keep every change safe, including the ones AI writes.";

export const PROOF_YEARS = "Nearly a decade on Salesforce";
export const PROOF_RELEASES =
  "Owned release management for four higher education engagements";

/** The case studies section: its data-section name and its anchor on the home page. */
const CASES_SECTION = "case-studies";

/** The resume page makes the PDF by itself when its address ends in this. */
const DOWNLOAD_HASH = "#download";

const COUNT_WORDS = [
  "",
  "One",
  "Two",
  "Three",
  "Four",
  "Five",
  "Six",
  "Seven",
  "Eight",
  "Nine",
  "Ten"
];

/**
 * Trimmed text, or null when the value is not a non blank string.
 * @param {*} value a value from the wire
 * @returns {string|null} the text
 */
function textOrNull(value) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/**
 * The certification line of the proof strip, counted as the certifications section counts them.
 * @param {object} timeline the getTimeline result, which leaves retired certifications out
 * @returns {string|null} for example "Seven active certifications", or null with none
 */
export function certificationProof(timeline) {
  const list =
    timeline && Array.isArray(timeline.certifications)
      ? timeline.certifications
      : [];
  const count = list.filter((item) => item && textOrNull(item.name)).length;
  if (!count) {
    return null;
  }
  return `${COUNT_WORDS[count] || count} active certification${count === 1 ? "" : "s"}`;
}

/**
 * Builds a site relative href from the community base path and a route URL.
 * @param {string} url route URL
 * @returns {string} href
 */
function toHref(url) {
  return `${basePath || ""}/${url}`;
}

export default class HeroBanner extends LightningElement {
  headshotUrl = HEADSHOT;
  name = "Ryan Bumstead";
  title = "Senior Solution Consultant at TELUS Digital";
  location = "Greater Toledo, Ohio";
  tourHref = firstStopHref();
  tourLabel = `Have ${TOUR_MINUTES} minutes? Take the guided tour`;
  casesHref = toHref(`#${CASES_SECTION}`);
  resumeHref = toHref(`resume${DOWNLOAD_HASH}`);
  header;
  timeline;

  @wire(getHeader)
  wiredHeader({ data }) {
    // An error or an empty header renders nothing extra: never a placeholder sentence.
    this.header = data || undefined;
  }

  @wire(getTimeline)
  wiredTimeline({ data }) {
    this.timeline = data || undefined;
  }

  get heroLine() {
    return textOrNull(this.header && this.header.heroLine);
  }

  get valueSentence() {
    return (
      textOrNull(this.header && this.header.valueSentence) || VALUE_FALLBACK
    );
  }

  get proofItems() {
    return [PROOF_YEARS, certificationProof(this.timeline), PROOF_RELEASES]
      .filter(Boolean)
      .map((text, index) => ({ key: `proof-${index}`, text }));
  }

  /**
   * The link's address moves to the case studies (c/caseStudyGrid). When the address already
   * ends there, following it again changes nothing, so the section is asked to show itself.
   */
  handleCasesClick(event) {
    if (window.location.hash === `#${CASES_SECTION}`) {
      event.preventDefault();
      jumpTo(CASES_SECTION);
    }
  }

  // Starts the tour. The link's own address, the first stop, is then followed.
  handleTourClick() {
    startTour();
  }
}
