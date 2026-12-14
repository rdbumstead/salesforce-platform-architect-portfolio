/**
 * @description       : The "How I build" note on the Delivery page. One short paragraph that says
 *                      who decides and who reviews, where AI tools come in and who is accountable,
 *                      with a link to the Governance page, where the checks every change passes are
 *                      shown. The wording is plain text in this file, so a change to it is one edit.
 *                      It names no tool or product.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @trailhead         : https://www.salesforce.com/trailblazer/rbumstead
 * @Created           : 12/11/2026
 **/
import { LightningElement } from "lwc";
import basePath from "@salesforce/community/basePath";

export const HEADING = "How I build";

export const NOTE =
  "I design the systems, make the decisions and review every change before it ships. AI tools write much of the code, working to my designs. Every change passes tests and static analysis on its pull request, and each production deploy needs my approval and a signed permit, shown on the Governance page. I am accountable for every change that goes to production.";

export const LINK_LABEL = "See the checks on Governance";

export default class BuildApproach extends LightningElement {
  heading = HEADING;
  text = NOTE;
  linkLabel = LINK_LABEL;

  get checksHref() {
    return `${basePath || ""}/governance`;
  }
}
