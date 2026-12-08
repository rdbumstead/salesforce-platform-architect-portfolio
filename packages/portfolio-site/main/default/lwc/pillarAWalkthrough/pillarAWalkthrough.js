/**
 * @description       : The Pillar A walkthrough: how one partner inquiry moves through the
 *                      Employer Hub, as eight numbered steps under a heading drawn like the
 *                      other section headings on the page. A step the design gives a business
 *                      outcome shows it under the step. The steps live in this file so the
 *                      page needs no rich text block, whose heading could not be styled from the
 *                      view.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @trailhead         : https://www.salesforce.com/trailblazer/rbumstead
 * @Created           : 10/26/2026
 **/
import { LightningElement } from "lwc";
import { onSectionJump, revealSection } from "c/sectionJump";

export const WALKTHROUGH_STEPS = [
  "An employer fills in the Employer Form on the education provider's website, or emails a staff member and the email is logged on the account automatically.",
  "The form finds or creates the employer's account and the contact, and links them.",
  "It creates one case for each kind of help the employer asked for.",
  "Each case is routed to the queue for the employer's industry, and the queue's members are notified.",
  "A queue member reviews the case. A service request, such as a job posting or a career event, is fulfilled from the case with a guided flow, and the case closes.",
  "A monetary request, such as a partner investment or corporate training, is converted to an opportunity, and the case closes.",
  "When the opportunity is won, a task reminds its owner to create the contract, which is created from the opportunity with the signed file.",
  "Every email, call, meeting, case, opportunity and contract sits on the partner's account, and dashboards report new inquiries by queue and the pipeline by stage."
];

/**
 * The business outcome each step serves, in step order, or null where the design states none.
 * A step with an outcome shows it under its text, after "Why it matters".
 */
export const STEP_OUTCOMES = [
  "Partners get one front door, by form or by email.",
  "Each partner has one home, so no department starts a second record for an employer another department already works with.",
  "Each request can go to the right team on its own, even when one partner asks for several things.",
  "Every request reaches the team that owns the relationships with employers in that industry.",
  null,
  "Leadership gets the shared investment numbers it did not have, from the pipeline.",
  null,
  "Departments see each other's work with a partner, and leadership reports on the whole relationship."
];

export default class PillarAWalkthrough extends LightningElement {
  _offSectionJump;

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

  get steps() {
    return WALKTHROUGH_STEPS.map((text, index) => ({
      key: `step-${index + 1}`,
      text,
      outcome: STEP_OUTCOMES[index] || null
    }));
  }
}
