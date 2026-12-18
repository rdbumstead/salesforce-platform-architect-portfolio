/**
 * @description       : The business architecture sections of the Business Architecture page,
 *                      drawn by the businessArchitectureSections component. The section
 *                      property picks which one this placement draws: context, approach,
 *                      outcome, or walkthrough, which is the default. The walkthrough is how one
 *                      partner inquiry moves through the Employer Hub, as eight numbered steps
 *                      under a heading drawn like the other section headings on the page. A step
 *                      the design gives a business outcome shows it under the step. Context,
 *                      Approach and Outcome are short sections that carry the contents pills'
 *                      jump marks of the same names, and Outcome states what was proposed and
 *                      claims no adoption or result. The text lives in this file so the page
 *                      needs no rich text block, whose heading could not be styled from the
 *                      view. The page places the component once for each section, so the
 *                      process maps, the walkthrough and the data model follow Approach.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @trailhead         : https://www.salesforce.com/trailblazer/rbumstead
 * @Created           : 10/26/2026
 **/
import { LightningElement, api } from "lwc";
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

/** The sections this component can draw, the first being the default. */
export const SECTIONS = ["walkthrough", "context", "approach", "outcome"];

export const CONTEXT_PROBLEM =
  "Several departments at an education provider worked with the same employer partners, and none could see what the others had agreed.";

export const CONTEXT_SERVICES =
  "The departments offer much the same services, a job posting, a career event or training, each to the employers in its own industries.";

export const APPROACH_HUB =
  "The Employer Hub gives each partner one home, routes every request to the right team and reports the results.";

export const APPROACH_MAPS =
  "The process maps, the walkthrough of one partner inquiry and the data model below show how.";

export const APPROACH_LEAD = `${APPROACH_HUB} ${APPROACH_MAPS}`;

export const OUTCOME_PROPOSED =
  "I proposed this design, and a demo of it, to a current client. The decision is with the client, and this page reports no adoption or result.";

export const OUTCOME_DESIGN =
  "It is designed so partners get one front door, departments see each other's work with a partner, and leadership reports on the whole relationship.";

export default class BusinessArchitectureSections extends LightningElement {
  _offSectionJump;
  _section = "walkthrough";

  /** One of context, approach, outcome or walkthrough. Anything else draws the walkthrough. */
  @api
  get section() {
    return this._section;
  }
  set section(value) {
    this._section = SECTIONS.includes(value) ? value : "walkthrough";
  }

  get isContext() {
    return this._section === "context";
  }

  get isApproach() {
    return this._section === "approach";
  }

  get isOutcome() {
    return this._section === "outcome";
  }

  get isWalkthrough() {
    return this._section === "walkthrough";
  }

  get contextProblem() {
    return CONTEXT_PROBLEM;
  }

  get contextServices() {
    return CONTEXT_SERVICES;
  }

  get approachHub() {
    return APPROACH_HUB;
  }

  get approachMaps() {
    return APPROACH_MAPS;
  }

  get outcomeProposed() {
    return OUTCOME_PROPOSED;
  }

  get outcomeDesign() {
    return OUTCOME_DESIGN;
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

  get steps() {
    return WALKTHROUGH_STEPS.map((text, index) => ({
      key: `step-${index + 1}`,
      text,
      outcome: STEP_OUTCOMES[index] || null,
      lead: STEP_OUTCOME_LEADS[index]
    }));
  }
}
