/**
 * @description       : The sections every story page ends with: "Alternatives considered" and
 *                      "Related decisions", after an "Outcome" section for a story whose page has
 *                      no outcome of its own (the employer hub, whose decision is with the client).
 *                      The alternatives sit under the decision they answer. Each decision is a
 *                      question as a third level heading, a line saying what I chose and then its
 *                      options. Each option is a native details element, closed, with the option as
 *                      its summary and the reason inside, so the text stays in the page for search.
 *                      A story may add a lead line above its decisions. The related decisions stay
 *                      open, under a line that says what a decision record is. An optional intro property adds one line under
 *                      the Alternatives heading. The three section headings are marked data-section
 *                      (where-it-stands, alternatives, decisions) and answer the contents pills'
 *                      jump through c/sectionJump. The view names the story with story-key, one of
 *                      business-architecture, nonprofit-solutions, delivery, glassops or governance, and the
 *                      text comes from the storyData module in this folder. Alternatives are a one
 *                      line option and a short reason. Related decisions are links to decision
 *                      records in docs/adr. A record the docs viewer lists opens in the viewer at
 *                      /docs?doc=adr-NNN, and any other opens its file on GitHub in a new tab. An
 *                      unknown or blank key draws nothing and takes no space. A related
 *                      decision the story gives an outcome sentence shows it under its note,
 *                      after an opening word the story picks, "Why it matters:" by default.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @trailhead         : https://www.salesforce.com/trailblazer/rbumstead
 * @Created           : 11/20/2026
 **/
import { LightningElement, api } from "lwc";
import basePath from "@salesforce/community/basePath";
import { REPO_URL } from "c/footer";
import { onSectionJump, revealSection } from "c/sectionJump";
import { STORIES } from "./storyData";

/**
 * Where one related decision opens: the docs viewer when it lists the record, the file on GitHub
 * when it does not.
 * @param {object} entry a related entry from storyData
 * @returns {string} the address
 */
function hrefFor(entry) {
  if (entry.onDocs) {
    return `${basePath || ""}/docs?doc=adr-${entry.adr}`;
  }
  return `${REPO_URL}/blob/main/docs/adr/${entry.file}`;
}

export default class StoryDecisions extends LightningElement {
  @api storyKey;
  /** An optional line under the Alternatives heading, set in the page's view. */
  @api intro;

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

  get introText() {
    return typeof this.intro === "string" ? this.intro.trim() : "";
  }

  get story() {
    const key = typeof this.storyKey === "string" ? this.storyKey.trim() : "";
    return Object.prototype.hasOwnProperty.call(STORIES, key)
      ? STORIES[key]
      : null;
  }

  get outcome() {
    const value = this.story ? this.story.outcome : null;
    return typeof value === "string" && value.trim() ? value.trim() : null;
  }

  get hasOutcome() {
    return this.outcome !== null;
  }

  get leadText() {
    const value = this.story ? this.story.lead : null;
    return typeof value === "string" ? value.trim() : "";
  }

  /** The decisions with their options, each option keyed for the list. */
  get decisions() {
    return this.story && Array.isArray(this.story.decisions)
      ? this.story.decisions.map((decision) => ({
          ...decision,
          alternatives: decision.alternatives.map((item, index) => ({
            ...item,
            key: `${decision.key}-${index + 1}`
          }))
        }))
      : [];
  }

  get hasAlternatives() {
    return this.decisions.length > 0;
  }

  get related() {
    return this.story
      ? this.story.related.map((entry) => ({
          ...entry,
          key: `adr-${entry.adr}`,
          href: hrefFor(entry),
          external: !entry.onDocs,
          outcome: this.outcomeFor(entry.adr),
          outcomeLead: this.outcomeLeadFor(entry.adr),
          target: entry.onDocs ? null : "_blank",
          rel: entry.onDocs ? null : "noopener noreferrer"
        }))
      : [];
  }

  /**
   * The business outcome this story gives a related decision, or null when it gives none.
   * @param {string} adr the decision number
   * @returns {string|null} the sentence
   */
  outcomeFor(adr) {
    const outcomes = this.story && this.story.outcomes;
    const value = outcomes ? outcomes[adr] : null;
    return typeof value === "string" && value.trim() ? value.trim() : null;
  }

  /**
   * The opening word of the business outcome for a related decision.
   * @param {string} adr the decision number
   * @returns {string} the word the story picks, or "Why it matters:"
   */
  outcomeLeadFor(adr) {
    const leads = this.story && this.story.outcomeLeads;
    const value = leads ? leads[adr] : null;
    return typeof value === "string" && value.trim()
      ? value.trim()
      : "Why it matters:";
  }

  get hasRelated() {
    return this.related.length > 0;
  }
}
