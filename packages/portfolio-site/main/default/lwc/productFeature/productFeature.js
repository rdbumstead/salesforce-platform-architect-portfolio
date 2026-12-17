/**
 * @description       : PROTOTYPE (SPAP-208), direction C. One product, told once, between the case
 *                      studies and the pillars. The words and the release facts come from
 *                      c/productData. The version this site deploys with is the published image
 *                      whose digest the deploy workflow pins, so it can trail the latest release
 *                      and the card says so. The deploy count is the one on the product's own
 *                      record (ProjectCardController.getHomeCaseStudies, a read the home page
 *                      already makes), and it shows only when the org computed it. A stored
 *                      figure was typed by hand, so it is left out.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @trailhead         : https://www.salesforce.com/trailblazer/rbumstead
 * @Created           : 12/17/2026
 **/
import { LightningElement, wire } from "lwc";
import getHomeCaseStudies from "@salesforce/apex/ProjectCardController.getHomeCaseStudies";
import { productView } from "c/productData";
import { onSectionJump, revealSection } from "c/sectionJump";

/** The product this section tells. */
export const FEATURED_PRODUCT = "glassops";

/** What the org calls a figure that was typed in and not counted. */
export const STORED = "stored";

/**
 * The figure on a product's record, or null when it is missing or was typed by hand.
 * @param {Array} cards the getHomeCaseStudies payload
 * @param {string} page the product's page
 * @returns {{metric: string, label: string}|null} the figure
 */
export function computedFigure(cards, page) {
  const card = (Array.isArray(cards) ? cards : []).find(
    (item) =>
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

export default class ProductFeature extends LightningElement {
  view = productView(FEATURED_PRODUCT);
  found = null;

  @wire(getHomeCaseStudies)
  wiredCards({ data }) {
    this.found = computedFigure(data, this.view.page);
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

  get figure() {
    return this.found ? this.found.metric : null;
  }

  get figureLabel() {
    return this.found ? this.found.label : null;
  }

  get rows() {
    const rows = this.view.rows.filter((row) => row.key !== "status");
    return this.view.deployVersion
      ? [
          ...rows,
          {
            key: "deploys",
            label: "This site deploys with",
            value: this.view.deployVersion
          }
        ]
      : rows;
  }
}
