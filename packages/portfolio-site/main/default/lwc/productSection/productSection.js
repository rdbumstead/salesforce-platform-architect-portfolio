/**
 * @description       : PROTOTYPE (SPAP-208). The products I maintain, between the case studies and
 *                      the pillars, drawn from c/productList. The product the list marks as
 *                      featured gets the full card: its story beside its release record. Every
 *                      other product is a compact row beneath it. One product reads as a single
 *                      feature, and adding another needs no change here. With no products there is
 *                      no section. The version this site deploys with is the published image whose
 *                      digest the deploy workflow pins. The deploy count is the one on the
 *                      product's own record (ProjectCardController.getHomeCaseStudies, a read the
 *                      home page already makes), and it shows only when the org computed it. A
 *                      stored figure was typed by hand, so it is left out.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @trailhead         : https://www.salesforce.com/trailblazer/rbumstead
 * @Created           : 12/17/2026
 **/
import { LightningElement, wire } from "lwc";
import getHomeCaseStudies from "@salesforce/apex/ProjectCardController.getHomeCaseStudies";
import { FEATURED, OTHERS, PRODUCTS, productView } from "c/productData";
import { onSectionJump, revealSection } from "c/sectionJump";
import { trackEvent, EVENTS } from "c/analyticsService";

/** What the org calls a figure that was typed in and not counted. */
export const STORED = "stored";

export const HEADING_ONE = "The product I maintain";
export const HEADING_MANY = "Products I maintain";
export const INTRO_MANY =
  "A case study shows one build. These are the tools I keep releasing.";

/**
 * The figure on a product's record, or null when it is missing or was typed by hand.
 * @param {Array} cards the getHomeCaseStudies payload
 * @param {string} page the product's page
 * @returns {{metric: string, label: string}|null} the figure
 */
export function computedFigure(cards, page) {
  const card = (Array.isArray(cards) ? cards : []).find(
    (item) =>
      page &&
      item &&
      typeof item.liveUrl === "string" &&
      item.liveUrl.replace(/[?#].*$/, "").endsWith(`/${page}`)
  );
  if (!card || !card.headlineMetric || !card.headlineLabel) {
    return null;
  }
  return card.headlineSource && card.headlineSource !== STORED
    ? { metric: card.headlineMetric, label: card.headlineLabel }
    : null;
}

export default class ProductSection extends LightningElement {
  hasProducts = PRODUCTS.length > 0;
  view = FEATURED ? productView(FEATURED.key) : null;
  others = OTHERS.map((item) => productView(item.key));
  found = null;

  @wire(getHomeCaseStudies)
  wiredCards({ data }) {
    this.found = this.view ? computedFigure(data, this.view.page) : null;
  }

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

  /** A click through to a product's page on this site. Links to GitHub are not counted. */
  handlePageClick(event) {
    const { product } = event.currentTarget.dataset;
    trackEvent(EVENTS.PRODUCT_LINK_FOLLOWED, {
      product,
      featured: Boolean(this.view && this.view.key === product),
      place: "section"
    });
  }

  get hasOthers() {
    return this.others.length > 0;
  }

  get heading() {
    return PRODUCTS.length > 1 ? HEADING_MANY : HEADING_ONE;
  }

  get intro() {
    return PRODUCTS.length === 1 && PRODUCTS[0].intro
      ? PRODUCTS[0].intro
      : INTRO_MANY;
  }

  get figure() {
    return this.found ? this.found.metric : null;
  }

  get figureLabel() {
    return this.found ? this.found.label : null;
  }
}
