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
 * What the proposed design means each step to give the business, in step order, or null where
 * the page states nothing beyond the step itself.
 * A step with an outcome shows it under its text, after "Why it matters".
 */
export const STEP_OUTCOMES = [
  null,
  "Designed so each partner has one home, where departments see each other's work with that partner.",
  null,
  null,
  null,
  "Leadership had no shared investment numbers, and the design puts them in the pipeline.",
  null,
  null
];

/** The opening words of each step's outcome, in step order. */
export const STEP_OUTCOME_LEADS = [
  "Why it matters:",
  "Why it matters:",
  "Why it matters:",
  "Why it matters:",
  "Why it matters:",
  "What leadership gets:",
  "Why it matters:",
  "Why it matters:"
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
      outcome: STEP_OUTCOMES[index] || null,
      lead: STEP_OUTCOME_LEADS[index]
    }));
  }
}
