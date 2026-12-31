/**
 * @description       : The home page section on GlassOps and how AI is governed, between the case
 *                      studies and my experience. It says who does what: the AI tools, me and
 *                      GlassOps. Two figures sit under the text, the production deploys that went
 *                      through GlassOps and the drills it refused on purpose. Both come from
 *                      GovernanceController.getGovernanceEvidence, the read the GlassOps and
 *                      Governance pages use, so the pages never disagree. A figure that cannot be
 *                      read is left out. The product comes from c/productList. Any product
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

  get hasFigures() {
    return this.figures.length > 0;
  }

  get hasOthers() {
    return this.others.length > 0;
  }
}
