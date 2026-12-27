/**
 * @description       : The home page project showcase, directly under the hero: a heading and a
 *                      short intro, then up to eight projects from
 *                      ProjectCardController.getHomeCaseStudies in two tiers. The first four rows
 *                      are the featured tier: full cards. A featured card whose figureKey has a
 *                      drawing in caseArt.js opens with an art strip across its top: an inline
 *                      SVG drawn from the real case on the site tokens, hidden from assistive
 *                      technology, shorter on a phone. Under the strip comes one line naming
 *                      the pillar the case belongs to, such as "Solution
 *                      Architecture · client work" (from c/pillarData), or "built and run
 *                      myself" for my own projects. A blank client line leaves that part out. A case that belongs to
 *                      no pillar shows the name of its own page or none. Then the title and the client line (ending in "private"
 *                      when c/caseStudyFigure marks the work as private client work), the
 *                      number with its label, my part, one "Context and decision" control that
 *                      opens a native details holding a line each labelled "Context" and
 *                      "Decision" (the card's title is in its summary for a screen reader,
 *                      hidden from sight), and "Read the case study" last, always on a row of
 *                      its own. The full size picture is not on the home page. Each case page
 *                      has it.
 *                      Each card number counts up once through c/countUp, the first time the
 *                      cards scroll into view after a scroll, unless the system asks for reduced
 *                      motion. The real number is in the markup from the start.
 *                      Row five on is "More work": compact rows in the same order as a card,
 *                      the title and the client line, the number, my part and the link, and no
 *                      picture. A line with
 *                      no text is left out, never a placeholder. No status pill is shown. A row
 *                      shows only with a title and a link, and a link is an http or https address
 *                      or a path on this site (isShownCase).
 *                      Following a link sends case_study_link_followed with the title, position
 *                      (1 based), total and tier (featured or more). The first time half the
 *                      section is on screen it sends case_studies_seen once, through trackEvent
 *                      and so through the same consent path as every event.
 *                      Renders nothing at all before the read returns, when no row can show or
 *                      when it fails, so there is never an empty heading.
 *                      While it shows cards its host element carries the id "case-studies", so
 *                      a link can reach it. revealHeading scrolls to the heading and
 *                      moves focus to it, and an address ending in #case-studies does the same,
 *                      on load or later. Scrolling is smooth unless the system "reduce motion"
 *                      setting is on (c/motionPreference). The width follows
 *                      --portfolio-content-width, with 1024px as the fallback.
 *                      View source and the data chip sit in one tools row: at the heading's end
 *                      from 1024px, the first width where both fit, and under the projects
 *                      below that, so a phone shows the first project close under the heading.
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
import { isPrivateFigure } from "c/caseStudyFigure";
import { PILLARS } from "c/pillarData";
import { PRODUCTS } from "c/productData";
import { onSectionJump, revealSection } from "c/sectionJump";
import { artFor, ART_VIEWBOX } from "./caseArt";
import { watchCountUp, figureAt, canCount } from "c/countUp";

export const ANCHOR_ID = "case-studies";
const ANCHOR_HASH = `#${ANCHOR_ID}`;
const MAX_CARDS = 8;
export const FEATURED_COUNT = 4;
export const TIER_FEATURED = "featured";
export const TIER_MORE = "more";

// Pages that belong to no pillar but have a name of their own on the card's line.
const OWN_PAGE_NAMES = Object.freeze({ glassops: "The GlassOps story" });

// A client line that marks the work as my own project, not an engagement.
const OWN_WORK = /personal project|open source/i;

/**
 * The client line with each " · " kept with the word after it, by a no break space, so a
 * wrapped line never ends on a dot.
 */
function glueDots(text) {
  return text ? text.replace(/ \u00B7 /g, " \u00B7\u00A0") : text;
}

/**
 * The client line as shown: private client work ends in " \u00B7 private", and private work
 * with no line of its own reads "Private client work". The picture decides what is private
 * (c/caseStudyFigure), so the stored line never has to say it.
 * @param {string|null} line the trimmed Client_Line__c
 * @param {boolean} isPrivate whether the card's figure is private client work
 * @returns {string|null} the text, or null when there is none
 */
function clientTextOf(line, isPrivate) {
  if (!isPrivate) return glueDots(line);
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
 * The pillar a case's page belongs to: the pillar whose page, or one of whose sub pages, the
 * case links to.
 * @param {string} value the stored Live_URL__c
 * @returns {object|undefined} the pillar from c/pillarData, or undefined
 */
export function pillarOf(value) {
  const path = pathOf(value);
  if (!path) {
    return undefined;
  }
  return PILLARS.find(
    (pillar) =>
      pillar.url === path || pillar.subLinks.some((link) => link.url === path)
  );
}

/**
 * The line under a featured card's art strip: "Solution Architecture · client work",
 * or "built and run myself" for my own project. A case with no pillar keeps the name of its own page when it has one.
 * A row with no client line makes no claim about whose work it was, unless its picture marks it
 * as private client work.
 * @param {object} row a ProjectCardController.CaseStudy
 * @returns {string|null} the line, or null when there is nothing to say
 */
export function pillarLineOf(row) {
  const line = textOrNull(row.clientLine);
  let origin = null;
  if (line && OWN_WORK.test(line)) {
    origin = "built and run myself";
  } else if (line || isPrivateFigure(textOrNull(row.figureKey))) {
    origin = "client work";
  }
  const pillar = pillarOf(row.liveUrl);
  const page = pillar ? pillar.pageLabel : OWN_PAGE_NAMES[pathOf(row.liveUrl)];
  return [page, origin].filter(Boolean).join(" · ") || null;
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
  // The count up of the card numbers: progress from 0 to 1 and whether it is running.
  countProgress = 1;
  counting = false;
  stopCount;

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
    if (this.stopCount) {
      this.stopCount();
      this.stopCount = undefined;
    }
  }

  renderedCallback() {
    if (this.hasCards) {
      this.watchSeen();
      this.watchCount();
    } else {
      this.stopWatching();
    }
    if (this.pendingHashReveal && this.hasCards) {
      this.pendingHashReveal = false;
      this.revealHeading(isReduced());
    }
  }

  // Counts every card number up once, the first time the cards scroll into view.
  watchCount() {
    if (this.stopCount) {
      return;
    }
    const list = this.template.querySelector('[data-id="cards"]');
    if (!list) {
      return;
    }
    this.stopCount = watchCountUp(list, (progress, counting) => {
      this.countProgress = progress;
      this.counting = counting;
    });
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

  get artViewBox() {
    return ART_VIEWBOX;
  }

  get shownRows() {
    return this.rows.slice(0, MAX_CARDS);
  }

  get cards() {
    return this.shownRows.map((row, index) => this.toCard(row, index));
  }

  get featuredCards() {
    return this.cards.filter((card) => card.isFeatured);
  }

  get moreCards() {
    return this.cards.filter((card) => !card.isFeatured);
  }

  get hasMore() {
    return this.moreCards.length > 0;
  }

  toCard(row, index) {
    const metric = textOrNull(row.headlineMetric);
    const label = textOrNull(row.headlineLabel);
    const title = textOrNull(row.title);
    const isFeatured = index < FEATURED_COUNT;
    const myPart = textOrNull(row.myPart);
    const contextLine = textOrNull(row.contextLine);
    const decisionLine = textOrNull(row.decisionLine);
    const figureKey = textOrNull(row.figureKey);
    return {
      key: row.key || `case-${index}`,
      title,
      position: index + 1,
      isFeatured,
      clientLine: textOrNull(row.clientLine),
      clientText: clientTextOf(
        textOrNull(row.clientLine),
        isPrivateFigure(figureKey)
      ),
      hasHeadline: Boolean(metric && label),
      headlineMetric: metric ? groupLeadingNumber(metric) : null,
      ...this.countParts(metric ? groupLeadingNumber(metric) : null),
      // The leading space keeps "$0 software licence cost" apart when read as one line. It is
      // a no-break space, so the label's first word always shares a line with the number's
      // last word, and a long number such as "35 production deploys" never stands alone.
      headlineLabel: label ? String.fromCharCode(160) + label : null,
      myPart,
      contextLine,
      decisionLine,
      // Context and Decision share one native details, so the lines stay in the page text
      // while closed. A card with neither line has no control at all.
      hasDetails: Boolean(contextLine || decisionLine),
      detailsFor: ` for ${title}`,
      // The art strip across the card's top and the pillar line under it, on featured cards
      // only. More work has neither.
      art: isFeatured ? artFor(figureKey) : null,
      pillarLine: isFeatured ? pillarLineOf(row) : null,
      href: toCaseHref(row.liveUrl),
      buttonLabel: `Read the case study: ${title}`
    };
  }

  /**
   * The count up parts of a card number: the class of the real number, hidden while its copy
   * counts, and the copy for this frame. A number that cannot count, such as "$0", never hides.
   * @param {string|null} metric the number as shown
   * @returns {object} metricClass, finalClass, isCounting and liveMetric
   */
  countParts(metric) {
    const isCounting = Boolean(this.counting && canCount(metric));
    return {
      metricClass: isCounting ? "metric-number count-cell" : "metric-number",
      finalClass: isCounting ? "count-final count-hidden" : "count-final",
      isCounting,
      liveMetric: isCounting ? figureAt(metric, this.countProgress) : null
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
      const place = Number(position);
      trackEvent(EVENTS.CASE_STUDY_LINK_FOLLOWED, {
        name,
        position: place,
        total: this.shownRows.length,
        tier: place <= FEATURED_COUNT ? TIER_FEATURED : TIER_MORE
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
      featured: Math.min(this.shownRows.length, FEATURED_COUNT)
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
