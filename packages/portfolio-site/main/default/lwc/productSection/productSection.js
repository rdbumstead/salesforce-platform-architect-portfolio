/**
 * @description       : The home page section on GlassOps and how AI is governed, between the case
 *                      studies and my experience. It says who does what: the AI tools, me and
 *                      GlassOps. Two figures sit under the text, the production deploys that went
 *                      through GlassOps and the drills it refused on purpose. Both come from
 *                      GovernanceController.getGovernanceEvidence, the read the GlassOps and
 *                      Governance pages use, so the pages never disagree. A figure that cannot be
 *                      read is left out. They count up once through c/countUp when they scroll
 *                      into view, unless the system asks for reduced motion. The product comes from c/productList. Any product
 *                      the list does not mark as featured is a compact row beneath. With no
 *                      products there is no section. The release facts sit on the GlassOps page.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @trailhead         : https://www.salesforce.com/trailblazer/rbumstead
 * @Created           : 12/17/2026
 **/
import { LightningElement, wire } from "lwc";
import getGovernanceEvidence from "@salesforce/apex/GovernanceController.getGovernanceEvidence";
import { FEATURED, OTHERS, PRODUCTS, productView } from "c/productData";
import { onSectionJump, revealSection } from "c/sectionJump";
import { trackEvent, EVENTS } from "c/analyticsService";
import { watchCountUp, figureAt } from "c/countUp";

/** Who does what when a change is made with AI tools. */
export const ROLES = Object.freeze([
  {
    who: "AI tools",
    does: "Draft code, tests and documents inside rules I set."
  },
  {
    who: "Me",
    does: "Design the change, review it and approve the deploy."
  },
  {
    who: "GlassOps",
    does: "Checks the change against policy, signs an allow or a deny, and stops when evidence is missing."
  }
]);

/**
 * The two figures from one evidence read. A figure that is missing or zero is left out.
 * @param {object} evidence the getGovernanceEvidence result
 * @returns {Array<{key: string, value: string, label: string}>} the figures
 */
export function governedFigures(evidence) {
  const runs = evidence && Array.isArray(evidence.runs) ? evidence.runs : [];
  return [
    {
      key: "governed-deploys",
      count: evidence ? evidence.governedTotal : 0,
      label: "governed production deploys since Nov 18, 2026"
    },
    {
      key: "refused-drills",
      count: runs.filter((run) => run && run.workflow === "drill").length,
      label: "drills it refused on purpose"
    }
  ]
    .filter(({ count }) => Number.isInteger(count) && count > 0)
    .map(({ key, count, label }) => ({
      key,
      label,
      value: count.toLocaleString("en-US")
    }));
}

export default class ProductSection extends LightningElement {
  hasProducts = PRODUCTS.length > 0;
  view = FEATURED ? productView(FEATURED.key) : null;
  others = OTHERS.map((item) => productView(item.key));
  roles = ROLES;
  figures = [];
  // The count up of the figures: progress from 0 to 1 and whether it is running.
  countProgress = 1;
  counting = false;
  stopCount;

  @wire(getGovernanceEvidence)
  wiredEvidence({ data }) {
    this.figures = governedFigures(data);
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
    if (this.stopCount) {
      this.stopCount();
      this.stopCount = undefined;
    }
  }

  // Counts the figures up once, the first time they scroll into view after a scroll.
  renderedCallback() {
    const list = this.template.querySelector('[data-id="figures"]');
    if (this.stopCount || !list) {
      return;
    }
    this.stopCount = watchCountUp(list, (progress, counting) => {
      this.countProgress = progress;
      this.counting = counting;
    });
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

  /** The figures with their count up parts: the real number hides while its copy counts. */
  get shownFigures() {
    return this.figures.map((figure) => ({
      ...figure,
      cellClass: this.counting ? "count-cell" : "count-plain",
      finalClass: this.counting ? "count-final count-hidden" : "count-final",
      isCounting: this.counting,
      live: this.counting ? figureAt(figure.value, this.countProgress) : null
    }));
  }

  get hasFigures() {
    return this.figures.length > 0;
  }

  get hasOthers() {
    return this.others.length > 0;
  }
}
