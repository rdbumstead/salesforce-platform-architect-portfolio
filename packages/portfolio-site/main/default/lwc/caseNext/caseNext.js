/**
 * @description       : The card at the end of a case study page that links to the next case study.
 *                      The four case studies run in one order, nonprofit-solutions,
 *                      business-architecture, delivery, glassops, and the last links back to the
 *                      first. The view names the page it sits on with the current property. An
 *                      unknown or blank key draws nothing and takes no space.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @trailhead         : https://www.salesforce.com/trailblazer/rbumstead
 * @Created           : 12/07/2026
 **/
import { LightningElement, api } from "lwc";
import basePath from "@salesforce/community/basePath";

/** The case studies in reading order. */
export const CASES = Object.freeze([
  {
    key: "nonprofit-solutions",
    title: "Solution Architecture",
    text: "Platform choice for a literacy nonprofit, from discovery to build."
  },
  {
    key: "business-architecture",
    title: "Business Architecture",
    text: "One front door for employer partners at an education provider."
  },
  {
    key: "delivery",
    title: "Delivery",
    text: "How this site is planned, tested and shipped."
  },
  {
    key: "glassops",
    title: "GlassOps",
    text: "The open source release pipeline behind every production deploy."
  }
]);

/**
 * The case study that follows one, wrapping from the last to the first.
 * @param {string} key the current page's key
 * @returns {object|null} the next case, or null for an unknown key
 */
export function nextCase(key) {
  const index = CASES.findIndex((item) => item.key === key);
  return index < 0 ? null : CASES[(index + 1) % CASES.length];
}

export default class CaseNext extends LightningElement {
  @api current;

  get next() {
    return nextCase(
      typeof this.current === "string" ? this.current.trim() : ""
    );
  }

  get hasNext() {
    return this.next !== null;
  }

  get title() {
    return this.next.title;
  }

  get text() {
    return this.next.text;
  }

  get href() {
    return `${basePath || ""}/${this.next.key}`;
  }
}
