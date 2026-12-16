/**
 * @description       : Home page hero, written for a recruiter's first look: the photo, the
 *                      name as the page's h1, the meta line (employer title and location), the
 *                      title line, one outcome sentence, the proof facts (the test counts, two
 *                      buttons and a sentence about the numbers) and the profile links, where
 *                      Resume sits. There are no chips. The project
 *                      showcase (c-case-study-grid) sits directly under the hero.
 *                      Name, meta line, location and photo are static so they paint without
 *                      waiting on Apex. The title line (heroLine) and the outcome sentence
 *                      (valueSentence) come from ResumeController.getHeader, which reads only
 *                      my Contact. The title line shows only when it is set, and nothing
 *                      extra shows when the read fails. The outcome sentence falls back to the
 *                      constant below.
 *                      The profile links are GitHub, LinkedIn and Trailhead from my
 *                      Contact's stored URLs (each only when set and safe, in a new tab), then
 *                      Resume and API docs, with the </> View source button at the end of the
 *                      same row. On a phone the photo sits beside the meta line and the name,
 *                      and the outcome sentence is the hero's larger display line.
 *                      One outcome line sits under the headline: the value sentence from the
 *                      header read, so I tune it in the record, or the WHY_FALLBACK
 *                      constant when it is blank or missing. Under it sit the proof facts with no
 *                      box around them: one monospace line of live test counts from
 *                      ProjectCardController.getBuildCounts (each part left out when its count
 *                      is missing, the whole line left out with no Apex count), then one note
 *                      saying these are this site's own tests and linking Delivery, where each
 *                      run is shown, then the hero's buttons, then the line on why the site is
 *                      built from my org (always shown) followed by how it works (hidden on
 *                      a phone). "Take the 12 minute tour" (the
 *                      minutes from c/pillarData) is the one primary button, on its own row. It
 *                      starts the tour (c/tourBar startTour) and goes straight to its first stop
 *                      as a plain link. If the tour cannot start (storage is blocked) the link
 *                      still opens that page. Under it sits one secondary button to the
 *                      architecture spec, where the guest access section stays reachable.
 *                      The case studies follow the hero directly, and the value sentence points
 *                      at them, so the hero has no button of its own to scroll there.
 *                      The pillars and their case studies live in c-site-build-section.
 *                      Under the hero sits the page's contents pills (c/contentsPills), one
 *                      button per home section, folded behind one "On this page" control on a
 *                      phone. The "What people say" pill shows only while the testimonials
 *                      section does, read from the same TestimonialController.getHomeTestimonials
 *                      the section reads.
 *                      From 900px a grid with a path of nodes (heroArt.js) is the hero's right
 *                      column, beside the text and never under it, softened at its edges and
 *                      hidden from assistive technology. Its nodes glow in turn only while the
 *                      system allows motion (c/motionPreference), and they stay still until the
 *                      page has checked.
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
import getBuildCounts from "@salesforce/apex/ProjectCardController.getBuildCounts";
import getStats from "@salesforce/apex/PortfolioStatsController.getStats";
import getHomeTestimonials from "@salesforce/apex/TestimonialController.getHomeTestimonials";
import HEADSHOT from "@salesforce/resourceUrl/Portfolio_Headshot";
import { TOUR_MINUTES } from "c/pillarData";
import { countCertifications } from "c/credentialsBand";
import { toExternalUrl } from "c/externalUrl";
import { startTour, firstStopHref } from "c/tourBar";
import { IS_STATIC } from "c/siteHost";
import { isReduced, onMotionChange } from "c/motionPreference";
import { heroArt, HERO_ART_VIEWBOX } from "./heroArt";

/**
 * The home page's contents pills under the hero, as Label=section pairs. Each section name is
 * the data-section mark on that section's heading in its own component.
 */
export const HOME_CONTENTS =
  "Case studies=case-studies|Six pillars=pillars|Experience=experience|Certifications=certifications|What people say=testimonials|Get in touch=contact";

/** The section name of the "What people say" pill, which shows only while that section does. */
export const TESTIMONIALS_SECTION = "testimonials";

/**
 * The contents pills for the home page. The "What people say" pill is left out unless the
 * section is on the page, which is when enough testimonials are approved.
 * @param {boolean} hasTestimonials whether the testimonials section shows
 * @returns {string} the Label=section pairs
 */
export function homeContents(hasTestimonials) {
  return HOME_CONTENTS.split("|")
    .filter(
      (part) => hasTestimonials || part.split("=")[1] !== TESTIMONIALS_SECTION
    )
    .join("|");
}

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
 * A whole number as a word up to ten, and as digits above ten.
 * @param {number} value a whole number from 0
 * @returns {string} the word or the digits
 */
export function numberWord(value) {
  return value >= 0 && value <= 10
    ? NUMBER_WORDS[value]
    : Number(value).toLocaleString("en-US");
}

/**
 * What the title line rests on. Shown with the title line and only while it shows. The
 * certification count is the one the certifications section draws. With no count the sentence
 * says "my certifications" and states no number.
 * @param {number} certifications how many certifications the section shows
 * @returns {string} the sentence
 */
export function titleBasisText(certifications) {
  const count = Number.isInteger(certifications) ? certifications : 0;
  let named = "my certifications";
  if (count > 0) {
    named = `my ${numberWord(count)} ${count === 1 ? "certification" : "certifications"}`;
  }
  return `Based on my freelance Application Architect work since 2021, the case studies below and ${named}.`;
}

/** Why the site is built from my org, ahead of how it works. Shown at every width. */
export const PROOF_WHY =
  "I built this site from my own Salesforce org so you can check every claim.";

/** How it works on the Salesforce site, where every section reads live. */
export const PROOF_LIVE =
  "Each case study, stat and timeline entry is a record in it, served through my own API.";

/** How it works on the static site, whose sections were read when it was built. */
export const PROOF_STATIC =
  "Each case study, stat and timeline entry is a record in it, read through an allowlisted API into static pages.";

/** Under the test counts: whose figures they are, and where each run is shown. */
export const STATS_NOTE_LEAD =
  "These are this site's own tests, not client results.";

/** The outcome line shown when my Contact's value sentence is blank or not yet read. */
export const WHY_FALLBACK =
  "Salesforce for schools and nonprofits should cost less, change safely and show its work. The case studies below show how I do each.";

/**
 * Trimmed text, or null when the value is not a non blank string.
 * @param {*} value a value from the wire
 * @returns {string|null} the text
 */
function textOrNull(value) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/**
 * A count formatted with thousands separators, or null when it is missing or not above zero.
 * @param {*} value a count from the wire
 * @returns {string|null} the formatted count
 */
function countText(value) {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.trunc(value).toLocaleString("en-US")
    : null;
}

/**
 * A coverage percentage as a whole percent, such as "99%", or null when it is missing or not
 * above zero. The test run after a deploy reports org coverage to the whole percent, so no
 * decimal is shown that the source does not have.
 * @param {*} value the coverage from 0 to 100
 * @returns {string|null} the text
 */
function coverageText(value) {
  return typeof value === "number" &&
    Number.isFinite(value) &&
    value > 0 &&
    value <= 100
    ? `${Math.round(value)}%`
    : null;
}

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec"
];

/**
 * The UTC day of a timestamp such as "2026-12-11T15:16:01.000Z", written "Dec 11, 2026", or null
 * when the value is missing or not a date.
 * @param {*} value the timestamp from the wire
 * @returns {string|null} the day
 */
function dayOrNull(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(
    typeof value === "string" ? value : ""
  );
  const month = match ? MONTHS[Number(match[2]) - 1] : null;
  return month ? `${month} ${Number(match[3])}, ${match[1]}` : null;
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
  tourLabel = `Take the ${TOUR_MINUTES} minute tour`;
  certificationCount = 0;
  proofWhy = PROOF_WHY;
  proofHow = IS_STATIC ? PROOF_STATIC : PROOF_LIVE;
  statsNoteLead = STATS_NOTE_LEAD;
  hasTestimonials = false;
  art = heroArt();
  artViewBox = HERO_ART_VIEWBOX;
  // The nodes glow only once the page knows motion is allowed. They start still.
  motionOn = false;
  _offMotion;
  header;

  connectedCallback() {
    this.motionOn = !isReduced();
    this._offMotion = onMotionChange((reduced) => {
      this.motionOn = !reduced;
    });
  }

  disconnectedCallback() {
    if (this._offMotion) {
      this._offMotion();
      this._offMotion = undefined;
    }
  }

  // The pills follow the page: "What people say" is there only while its section is.
  get contents() {
    return homeContents(this.hasTestimonials);
  }

  get artClass() {
    return this.motionOn ? "hero-art hero-art-live" : "hero-art";
  }

  // Undefined until the build counts read returns. An error keeps the stats line off.
  counts;
  @wire(getHeader)
  wiredHeader({ data }) {
    // An error or an empty header renders nothing extra: never a placeholder sentence.
    this.header = data || undefined;
  }

  // The certifications the Certifications section draws, from the same read it makes, so the
  // title line's count is the section's count.
  @wire(getTimeline)
  wiredTimeline({ data }) {
    this.certificationCount = countCertifications(data);
  }

  get titleBasis() {
    return titleBasisText(this.certificationCount);
  }

  // The day the newest deploy with a test result completed, from the numbers panel's own read.
  testsDay = null;
  @wire(getStats)
  wiredStats({ data }) {
    this.testsDay = data ? dayOrNull(data.latestTestsAt) : null;
  }

  // The same cacheable read c-site-build-section makes, so the counts come from one source.
  @wire(getBuildCounts)
  wiredBuildCounts({ data }) {
    this.counts = data || undefined;
  }

  // The same cacheable read c-home-testimonials makes. It returns nothing until enough
  // testimonials are approved, and then the section and its pill appear together.
  @wire(getHomeTestimonials)
  wiredHomeTestimonials({ data }) {
    this.hasTestimonials = Array.isArray(data)
      ? data.some(
          (item) =>
            item && typeof item.sentence === "string" && item.sentence.trim()
        )
      : false;
  }

  get heroLine() {
    return textOrNull(this.header && this.header.heroLine);
  }

  get valueSentence() {
    return textOrNull(this.header && this.header.valueSentence) || WHY_FALLBACK;
  }

  /** One monospace line of live test stats. Each part drops out when its count is missing. */
  get statsText() {
    const parts = this.statsList;
    return parts ? parts.join(" · ") : null;
  }

  /**
   * The same stats as parts, for the template. Every part after the first carries its " · "
   * separator, so a part that wraps to a new line takes its separator with it, where the
   * panel's clip hides it. A line never ends or starts with a separator.
   */
  get statsParts() {
    const parts = this.statsList || [];
    return parts.map((text, index) => ({
      key: `stat-${index}`,
      text,
      sep: index > 0 ? " · " : null
    }));
  }

  get statsList() {
    const apex = countText(this.counts && this.counts.apexPassed);
    if (!apex) {
      return null;
    }
    const coverage = coverageText(this.counts.coverage);
    const jest = countText(this.counts.jestPassed);
    const day = this.testsDay;
    return [
      `${apex} Apex tests passing at the last successful deploy${day ? `, ${day}` : ""}`,
      coverage ? `${coverage} of Apex lines covered` : null,
      jest ? `${jest} Jest tests passing${day ? " at that deploy" : ""}` : null
    ].filter(Boolean);
  }

  get docsHref() {
    return toHref("docs");
  }

  get deliveryHref() {
    return toHref("delivery");
  }

  get resumeHref() {
    return toHref("resume");
  }

  get profileLinks() {
    const links = [];
    const gitHubHref = toExternalUrl(this.header && this.header.gitHubUrl);
    const linkedInHref = toExternalUrl(this.header && this.header.linkedInUrl);
    const trailheadHref = toExternalUrl(
      this.header && this.header.trailheadUrl
    );
    if (gitHubHref) {
      links.push({
        key: "github",
        label: "GitHub",
        href: gitHubHref,
        external: true,
        isGitHub: true
      });
    }
    if (linkedInHref) {
      links.push({
        key: "linkedin",
        label: "LinkedIn",
        href: linkedInHref,
        external: true,
        isLinkedIn: true
      });
    }
    if (trailheadHref) {
      links.push({
        key: "trailhead",
        label: "Trailhead",
        href: trailheadHref,
        external: true,
        isTrailhead: true
      });
    }
    links.push({
      key: "resume",
      label: "Resume",
      href: this.resumeHref,
      isResume: true
    });
    links.push({
      key: "api-docs",
      label: "API docs",
      href: toHref("api-lab/reference"),
      isApi: true
    });
    return links.map((link) => ({
      ...link,
      target: link.external ? "_blank" : undefined,
      rel: link.external ? "noopener noreferrer" : undefined
    }));
  }

  // Starts the tour. The link's own address, the first stop, is then followed.
  handleTourClick() {
    startTour();
  }
}
