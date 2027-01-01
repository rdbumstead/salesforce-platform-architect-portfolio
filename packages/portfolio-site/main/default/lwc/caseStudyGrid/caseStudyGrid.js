/**
 * @description       : The home page case studies, directly under the hero: a heading and the
 *                      first three rows of ProjectCardController.getHomeCaseStudies as cards. The
 *                      other rows stay on their own pages and in the Work menu. A page the home
 *                      page tells as a product is left out here.
 *                      A card reads top to bottom: a picture when its figureKey has one in
 *                      caseArt.js, whose work it was, the title, the headline with its caption
 *                      under it, my part and the link. The whole card follows the link. A line
 *                      with no text is left out, never a placeholder. The line on whose work it
 *                      was ends in "private" when c/caseStudyFigure marks it as private client
 *                      work and the line does not already say so.
 *                      A row shows only with a title and a link, and a link is an http or https
 *                      address or a path on this site (isShownCase). A link that leaves the site
 *                      opens a new tab and says so.
 *                      Following a link sends case_study_link_followed with the title, position
 *                      (1 based), total and tier. The first time half the section is on screen it
 *                      sends case_studies_seen once. Both go through trackEvent and so through
 *                      the same consent path as every event.
 *                      Each card's number counts up once through c/countUp, and the bars in a
 *                      picture grow through c/revealOnScroll, when they scroll into view. Both
 *                      are in the markup in full from the start and hold still under reduced
 *                      motion.
 *                      Renders nothing at all before the read returns, when no row can show or
 *                      when it fails, so there is never an empty heading.
 *                      While it shows cards its host element carries the id "case-studies", so
 *                      a link can reach it. revealHeading scrolls to the heading and
 *                      moves focus to it, and an address ending in #case-studies does the same,
 *                      on load or later. Scrolling is smooth unless the system "reduce motion"
 *                      setting is on (c/motionPreference).
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @trailhead         : https://www.salesforce.com/trailblazer/rbumstead
 * @Created           : 10/26/2026
 **/
import { LightningElement, api, wire } from "lwc";
import basePath from "@salesforce/community/basePath";
import getHomeCaseStudies from "@salesforce/apex/ProjectCardController.getHomeCaseStudies";
import { toExternalUrl } from "c/externalUrl";
import { trackEvent, EVENTS } from "c/analyticsService";
import { isReduced } from "c/motionPreference";
import { watchCountUp, figureAt, canCount } from "c/countUp";
import { fillOnView } from "c/revealOnScroll";
import { isPrivateFigure } from "c/caseStudyFigure";
import { PRODUCTS } from "c/productData";
import { onSectionJump, revealSection } from "c/sectionJump";
import { artFor } from "./caseArt";

export const ANCHOR_ID = "case-studies";
const ANCHOR_HASH = `#${ANCHOR_ID}`;

/** How many case studies the home page shows. */
export const MAX_CARDS = 3;
export const TIER_FEATURED = "featured";

/**
 * The client line with each " · " kept with the word after it, by a no break space, so a
 * wrapped line never ends on a dot.
 */
function glueDots(text) {
  return text ? text.replace(/ \u00B7 /g, " \u00B7\u00A0") : text;
}

/**
 * The client line as shown: private client work ends in "private", and private work with no line
 * of its own reads "Private client work". The picture decides what is private
 * (c/caseStudyFigure), and a line that already says so is left alone.
 * @param {string|null} line the trimmed Client_Line__c
 * @param {boolean} isPrivate whether the card's figure is private client work
 * @returns {string|null} the text, or null when there is none
 */
function clientTextOf(line, isPrivate) {
  if (!isPrivate || /\bprivate\b/i.test(line || "")) return glueDots(line);
  return line ? glueDots(`${line} \u00B7 private`) : "Private client work";
}

/**
 * Trimmed text, or null when the value is not a non blank string.
 * @param {*} value a value from the wire
 * @returns {string|null} the text
 */
function textOrNull(value) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/**
 * Thousands separators on a whole number at the start of a card's number, so a computed
 * "1701 Apex tests" reads "1,701 Apex tests". Numbers under 1000, and text that does not start
 * with a whole number, such as "$0", are left as they are. The same rule as the build section's
 * cards, kept here so the home bundle does not load that component.
 * @param {string} value the number text
 * @returns {string} the text with its leading number grouped
 */
export function groupLeadingNumber(value) {
  return value.replace(/^\d{4,}(?=\s|$)/, (digits) =>
    Number(digits).toLocaleString("en-US")
  );
}

/**
 * A card's link: a path on this site under the base path, or a safe http or https address.
 * Anything else gives no link.
 * @param {string} value the stored Live_URL__c
 * @returns {string|null} the href
 */
export function toCaseHref(value) {
  const text = textOrNull(value);
  if (!text) {
    return null;
  }
  if (text.startsWith("/") && !text.startsWith("//")) {
    return `${basePath || ""}${text}`;
  }
  return /^https?:\/\//i.test(text) ? toExternalUrl(text) : null;
}

/**
 * The path of a case's link without a host, query, hash or edge slashes, or null for none.
 * @param {string} value the stored Live_URL__c
 * @returns {string|null} the path such as "business-architecture"
 */
function pathOf(value) {
  const text = textOrNull(value);
  if (!text) {
    return null;
  }
  const path = text
    .replace(/^https?:\/\/[^/]+/i, "")
    .replace(/[?#].*$/, "")
    .replace(/^\/+|\/+$/g, "");
  return path || null;
}

/**
 * Whether a case's link stays on this site: a path, or an address on my own domain.
 * @param {string} value the stored Live_URL__c
 * @returns {boolean} true for a page of this site
 */
function isOwnPage(value) {
  return /^(?:\/(?!\/)|https?:\/\/(?:www\.)?ryanbumstead\.com(?:[/?#]|$))/i.test(
    textOrNull(value) || ""
  );
}

/** Pages the home page tells as a product, so the grid does not tell them a second time. */
const PRODUCT_PAGES = new Set(
  PRODUCTS.map((product) => product.page).filter(Boolean)
);

/**
 * Whether a case study row can show as a card: it has a title and a usable link.
 * @param {object} row a ProjectCardController.CaseStudy
 * @returns {boolean} true when the card shows
 */
export function isShownCase(row) {
  return Boolean(
    row &&
    textOrNull(row.title) &&
    toCaseHref(row.liveUrl) &&
    !PRODUCT_PAGES.has(pathOf(row.liveUrl))
  );
}

export default class CaseStudyGrid extends LightningElement {
  rows = [];
  hashListener = () => this.revealFromHash();
  pendingHashReveal = false;
  seenSent = false;
  observer;
  // How far each card's number has counted, by card key, while it counts.
  counts = {};
  // The bars already handed to fillOnView, and what stops each count and fill, by card key.
  filledBars = new WeakSet();
  stopCounts = new Map();
  stopFills = [];

  connectedCallback() {
    window.addEventListener("hashchange", this.hashListener);
    this._offSectionJump = onSectionJump((section) =>
      revealSection(this.template, section)
    );
    this.pendingHashReveal = this.hashMatches();
  }

  disconnectedCallback() {
    window.removeEventListener("hashchange", this.hashListener);
    if (this._offSectionJump) {
      this._offSectionJump();
      this._offSectionJump = undefined;
    }
    this.stopWatching();
    this.stopCounts.forEach((stop) => stop());
    this.stopCounts.clear();
    this.stopFills.forEach((stop) => stop());
    this.stopFills = [];
  }

  renderedCallback() {
    if (this.hasCards) {
      this.watchSeen();
      this.watchCounts();
      this.fillBars();
    } else {
      this.stopWatching();
    }
    if (this.pendingHashReveal && this.hasCards) {
      this.pendingHashReveal = false;
      this.revealHeading(isReduced());
    }
  }

  // Counts each card's number up once, the first time that number scrolls into view. Each is
  // watched alone, because the cards stack on a phone.
  watchCounts() {
    this.template.querySelectorAll('[data-id="metric"]').forEach((metric) => {
      const { key } = metric.dataset;
      if (this.stopCounts.has(key)) {
        return;
      }
      this.stopCounts.set(
        key,
        watchCountUp(metric, (progress, counting) => {
          this.counts = {
            ...this.counts,
            [key]: counting ? progress : undefined
          };
        })
      );
    });
  }

  // Lets the bars in the pictures grow from empty as they scroll into view, each bar once.
  fillBars() {
    const fresh = Array.from(this.template.querySelectorAll(".fill")).filter(
      (bar) => !this.filledBars.has(bar)
    );
    if (fresh.length > 0) {
      fresh.forEach((bar) => this.filledBars.add(bar));
      this.stopFills.push(fillOnView(fresh));
    }
  }

  @wire(getHomeCaseStudies)
  wiredCaseStudies({ data, error }) {
    if (Array.isArray(data)) {
      this.rows = data.filter(isShownCase);
    } else if (error || data === null) {
      // An extra on the home page: on an error it stays hidden.
      this.rows = [];
    }
    this.syncAnchor();
  }

  get hasCards() {
    return this.rows.length > 0;
  }

  get shownRows() {
    return this.rows.slice(0, MAX_CARDS);
  }

  get cards() {
    return this.shownRows.map((row, index) => this.toCard(row, index));
  }

  toCard(row, index) {
    const metric = textOrNull(row.headlineMetric);
    const label = textOrNull(row.headlineLabel);
    const title = textOrNull(row.title);
    const figureKey = textOrNull(row.figureKey);
    const isExternal = !isOwnPage(row.liveUrl);
    const key = row.key || `case-${index}`;
    const shownMetric = metric ? groupLeadingNumber(metric) : null;
    return {
      key,
      title,
      position: index + 1,
      clientText: clientTextOf(
        textOrNull(row.clientLine),
        isPrivateFigure(figureKey)
      ),
      hasHeadline: Boolean(metric && label),
      headlineMetric: shownMetric,
      ...this.countParts(key, shownMetric),
      headlineLabel: label,
      myPart: textOrNull(row.myPart),
      art: artFor(figureKey),
      href: toCaseHref(row.liveUrl),
      target: isExternal ? "_blank" : undefined,
      rel: isExternal ? "noopener noreferrer" : undefined,
      linkLabel: `Read the case study: ${title}${isExternal ? ", opens in a new tab" : ""}`
    };
  }

  /**
   * The count up parts of one card's number: the real number hides while its copy counts.
   * @param {string} key the card's key
   * @param {string|null} metric the number as shown
   * @returns {object} metricClass, finalClass, isCounting and liveMetric
   */
  countParts(key, metric) {
    const progress = this.counts[key];
    const isCounting = progress !== undefined && canCount(metric);
    return {
      metricClass: isCounting ? "metric-number count-cell" : "metric-number",
      finalClass: isCounting ? "count-final count-hidden" : "count-final",
      isCounting,
      liveMetric: isCounting ? figureAt(metric, progress) : null
    };
  }

  /**
   * Scrolls to the section heading and moves focus to it.
   * @param {boolean} reduced true when the system asks for less motion
   * @returns {boolean} true when the heading was there to move to
   */
  @api
  revealHeading(reduced) {
    const heading = this.template.querySelector('[data-id="case-heading"]');
    if (!heading) {
      return false;
    }
    if (typeof heading.scrollIntoView === "function") {
      heading.scrollIntoView({
        behavior: reduced ? "auto" : "smooth",
        block: "start"
      });
    }
    heading.focus({ preventScroll: true });
    return true;
  }

  handleLinkClick(event) {
    const { name, position } = event.currentTarget.dataset;
    if (name) {
      trackEvent(EVENTS.CASE_STUDY_LINK_FOLLOWED, {
        name,
        position: Number(position),
        total: this.shownRows.length,
        tier: TIER_FEATURED
      });
    }
  }

  // Sends case_studies_seen once, the first time half the section, or half the window when
  // the section is taller than the window, is on screen.
  watchSeen() {
    if (
      this.seenSent ||
      this.observer ||
      typeof window.IntersectionObserver !== "function"
    ) {
      return;
    }
    const section = this.template.querySelector("section");
    if (!section) {
      return;
    }
    this.observer = new window.IntersectionObserver(
      (entries) => entries.forEach((entry) => this.handleSeen(entry)),
      { threshold: [0, 0.25, 0.5, 0.75, 1] }
    );
    this.observer.observe(section);
  }

  handleSeen(entry) {
    if (this.seenSent || !entry.isIntersecting) {
      return;
    }
    const windowHeight = entry.rootBounds ? entry.rootBounds.height : 0;
    const half =
      entry.intersectionRatio >= 0.5 ||
      (windowHeight > 0 && entry.intersectionRect.height >= windowHeight / 2);
    if (!half) {
      return;
    }
    this.seenSent = true;
    this.stopWatching();
    trackEvent(EVENTS.CASE_STUDIES_SEEN, {
      total: this.shownRows.length,
      featured: this.shownRows.length
    });
  }

  stopWatching() {
    if (this.observer) {
      this.observer.disconnect();
      this.observer = undefined;
    }
  }

  hashMatches() {
    try {
      return window.location.hash === ANCHOR_HASH;
    } catch {
      return false;
    }
  }

  revealFromHash() {
    if (this.hashMatches()) {
      this.revealHeading(isReduced());
    }
  }

  // The id is set only while there is a section to reach, so a link to an empty section
  // falls back to the plain address.
  syncAnchor() {
    if (this.hasCards) {
      this.setAttribute("id", ANCHOR_ID);
    } else {
      this.removeAttribute("id");
    }
  }
}
