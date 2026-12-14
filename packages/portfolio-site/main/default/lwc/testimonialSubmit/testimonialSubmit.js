/**
 * @description       : Testimonial form for the public site (ADR-005). A visitor gives a name, an
 *                      optional title, how they know me and a tone, then writes one review in one
 *                      box. Under the box sit starters: short phrases that drop their text into
 *                      the box when tapped. They are only a start. The box is the only thing sent,
 *                      to TestimonialController.submitOwnTestimonial, so the words saved are the
 *                      words in the box. A starter is a real button with aria-pressed, which reads
 *                      true while its text is in the box and removes it when tapped again. Adding
 *                      one announces itself in a polite line and moves focus into the box with the
 *                      cursor at the end. Someone who just types never has to touch one. The tone
 *                      (Professional or Casual) chooses which starters show and travels with the
 *                      review, as the relationship does. A Recruiter or a Fan or visitor sees only
 *                      the outcomes anyone could say. Starters come from Testimonial_Fragment__mdt
 *                      through TestimonialController.getFragments, and the form still works when
 *                      they cannot load. The box shows its count against its limit and warns near
 *                      it (c/fieldLimit). The submit button stays focusable, and while a send is in
 *                      flight it reports itself unavailable with aria-disabled. A send with
 *                      something missing or too long shows a message under each field that needs
 *                      one, then moves focus to the first of them once the messages have rendered.
 *                      The server checks every field again and stores each review unapproved. A
 *                      saved review replaces the form with a short thank you panel that fades in
 *                      and takes focus. Each submit the server answers sends testimonial_submitted
 *                      with the tone and the outcome (accepted, rate_limited or invalid) and
 *                      nothing the visitor typed or chose.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @trailhead         : https://www.salesforce.com/trailblazer/rbumstead
 * @Created           : 01/03/2026
 **/
import { LightningElement, api, wire } from "lwc";
import getFragments from "@salesforce/apex/TestimonialController.getFragments";
import submitOwnTestimonial from "@salesforce/apex/TestimonialController.submitOwnTestimonial";
import { trackEvent, EVENTS } from "c/analyticsService";
import { limitState } from "c/fieldLimit";

// Limits mirror TestimonialController (MAX_AUTHOR_NAME_LENGTH, MAX_OWN_WORDS_LENGTH and the
// Author_Title__c field length). The server stays the authority.
export const MAX_NAME_LENGTH = 80;
export const MAX_TITLE_LENGTH = 100;
export const MAX_OWN_WORDS_LENGTH = 255;
export const RELATIONSHIPS = ["Manager", "Peer", "Client", "Recruiter", "Fan"];
export const ANYONE_ONLY = ["Recruiter", "Fan"];
export const VIBE_PROFESSIONAL = "Professional";
export const VIBE_CASUAL = "Casual";
export const VIBES = [VIBE_PROFESSIONAL, VIBE_CASUAL];
export const AUDIENCE_ANYONE = "Anyone";
// Starters in view before "More starters". The rest stay in the page, folded.
export const VISIBLE_STARTERS = 6;

export const SUCCESS_TITLE = "Thank you.";
export const SUCCESS_MESSAGE =
  "Your review was received and will appear once it is approved.";
const FALLBACK_ERROR = "Your testimonial could not be saved. Try again later.";
const LOAD_NOTE = "Starters could not load. You can still write your review.";
// TestimonialController's message when one address sends too many reviews in a minute. The
// analytics outcome is the only thing that reads it.
export const RATE_LIMITED_TEXT = "Too many submissions. Try again in a minute.";

// The message under each field that fails on submit.
export const FIELD_ERRORS = {
  authorName: "Enter your name.",
  authorNameLong: `Use ${MAX_NAME_LENGTH} characters or fewer.`,
  authorTitle: `Use ${MAX_TITLE_LENGTH} characters or fewer.`,
  relationship: "Choose how you know me.",
  ownWords: "Write your review.",
  ownWordsLong: `Use ${MAX_OWN_WORDS_LENGTH} characters or fewer.`
};

// The order a visitor meets the fields in, so the first invalid one gets focus.
export const FIELD_ORDER = [
  "authorName",
  "authorTitle",
  "relationship",
  "ownWords"
];

const RELATIONSHIP_LABELS = {
  Manager: "Manager",
  Peer: "Peer",
  Client: "Client",
  Recruiter: "Recruiter",
  Fan: "Fan or visitor"
};

function emptyForm() {
  return {
    authorName: "",
    authorTitle: "",
    relationship: "",
    ownWords: "",
    website: "",
    vibeMode: VIBE_PROFESSIONAL
  };
}

function without(errors, ...names) {
  const next = { ...errors };
  names.forEach((name) => delete next[name]);
  return next;
}

export function errorMessage(error) {
  if (error && error.body && typeof error.body.message === "string") {
    return error.body.message;
  }
  if (error && Array.isArray(error.body) && error.body.length) {
    return error.body.map((entry) => entry.message).join(", ");
  }
  return FALLBACK_ERROR;
}

/**
 * The text a starter drops into the review. A strength reads as the end of a sentence about me,
 * so it gets my name in front and a full stop. An outcome is already a sentence.
 * @param {object} fragment a record from getFragments
 * @returns {string} the text to put in the box
 */
export function starterText(fragment) {
  return fragment.slot === "Strength"
    ? `Ryan ${fragment.text}.`
    : fragment.text;
}

/**
 * Adds a starter's text to the end of the review, with one space between.
 * @param {string} words the review so far
 * @param {string} text the starter text
 * @returns {string} the review with the text added
 */
export function addStarter(words, text) {
  if (!words.length || /\s$/.test(words)) {
    return `${words}${text}`;
  }
  return `${words} ${text}`;
}

/**
 * Takes a starter's text out of the review, with the space that joined it.
 * @param {string} words the review so far
 * @param {string} text the starter text
 * @returns {string} the review without the first copy of the text
 */
export function removeStarter(words, text) {
  const at = words.indexOf(text);
  if (at < 0) {
    return words;
  }
  const before = words.slice(0, at);
  const after = words.slice(at + text.length);
  if (/\s$/.test(before)) {
    return `${before.replace(/\s+$/, "")}${after}`;
  }
  return `${before}${after.replace(/^\s+/, "")}`;
}

// Strengths and outcomes take turns, so the first starters in view are a mix of both.
function interleave(first, second) {
  const out = [];
  const length = Math.max(first.length, second.length);
  for (let i = 0; i < length; i++) {
    if (i < first.length) {
      out.push(first[i]);
    }
    if (i < second.length) {
      out.push(second[i]);
    }
  }
  return out;
}

export default class TestimonialSubmit extends LightningElement {
  /**
   * True while the switch for this form reads recorded on the static build. The form shows in
   * full with every control off and sends nothing. Salesforce never sets it.
   */
  @api paused = false;
  /** The profile links the paused note shows, each { label, url }. Only https links show. */
  @api pausedLinks = [];

  get pausedLinkItems() {
    return (Array.isArray(this.pausedLinks) ? this.pausedLinks : []).filter(
      (link) =>
        link &&
        String(link.url || "")
          .toLowerCase()
          .startsWith("https://")
    );
  }

  form = emptyForm();
  fragments = [];
  loadError = "";
  isSubmitting = false;
  isSent = false;
  serverError = "";
  errors = {};
  starterAnnouncement = "";
  showAllStarters = false;
  startedAt = Date.now();

  maxNameLength = MAX_NAME_LENGTH;
  maxTitleLength = MAX_TITLE_LENGTH;
  maxOwnWordsLength = MAX_OWN_WORDS_LENGTH;
  successTitle = SUCCESS_TITLE;
  successMessage = SUCCESS_MESSAGE;
  loadNote = LOAD_NOTE;

  connectedCallback() {
    this.startedAt = Date.now();
  }

  renderedCallback() {
    // The folded starters stay in the page for find in page. The attribute is set here
    // because the template cannot bind the until-found value.
    const folded = this.template.querySelector('[data-id="more-starters"]');
    if (folded) {
      if (this.showAllStarters) {
        folded.removeAttribute("hidden");
      } else {
        folded.setAttribute("hidden", "until-found");
      }
    }
    // A starter changes the review from code, and a box is not reliably updated by a template
    // binding, so the box is set here. While someone types the two already match.
    const review = this.template.querySelector('[name="ownWords"]');
    if (review && review.value !== this.form.ownWords) {
      review.value = this.form.ownWords;
    }
    if (this.focusSuccess) {
      this.focusSuccess = false;
      const success = this.template.querySelector('[data-id="success"]');
      if (success) {
        success.focus();
      }
    }
    if (this.focusReview) {
      this.focusReview = false;
      const box = this.template.querySelector('[name="ownWords"]');
      if (box) {
        box.focus();
        const end = box.value.length;
        box.setSelectionRange(end, end);
      }
    }
    if (this.focusInvalid) {
      const name = this.focusInvalid;
      this.focusInvalid = null;
      this.focusField(name);
    }
  }

  @wire(getFragments)
  wiredFragments({ data, error }) {
    if (data) {
      this.fragments = data;
      this.loadError = "";
    } else if (error) {
      this.fragments = [];
      this.loadError = LOAD_NOTE;
    }
  }

  get relationshipOptions() {
    return RELATIONSHIPS.map((value) => ({
      value,
      label: RELATIONSHIP_LABELS[value],
      checked: value === this.form.relationship
    }));
  }

  get vibeOptions() {
    return VIBES.map((value) => ({
      value,
      label: value,
      checked: value === this.form.vibeMode
    }));
  }

  get isCasual() {
    return this.form.vibeMode === VIBE_CASUAL;
  }

  get vibeHint() {
    return this.isCasual
      ? "Casual shows the fun starters. Your review is marked casual."
      : "Professional shows the formal starters. Your review is marked professional.";
  }

  /**
   * Every starter for the chosen tone, strengths and outcomes taking turns. A recruiter or a
   * visitor sees only the outcomes anyone could say.
   * @returns {object[]} fragment records, each with its slot and text
   */
  get starterFragments() {
    const anyoneOnly = ANYONE_ONLY.includes(this.form.relationship);
    const own = this.fragments.filter((f) => f.vibe === this.form.vibeMode);
    const strengths = own.filter((f) => f.slot === "Strength");
    const outcomes = own.filter(
      (f) =>
        f.slot === "Outcome" && (!anyoneOnly || f.audience === AUDIENCE_ANYONE)
    );
    return interleave(strengths, outcomes);
  }

  starterItems(fragments) {
    return fragments.map((fragment) => {
      const insert = starterText(fragment);
      const pressed = this.form.ownWords.includes(insert);
      return {
        id: fragment.id,
        label: fragment.text,
        pressed: pressed ? "true" : "false",
        isPressed: pressed
      };
    });
  }

  get visibleStarters() {
    return this.starterItems(this.starterFragments.slice(0, VISIBLE_STARTERS));
  }

  get moreStarters() {
    return this.starterItems(this.starterFragments.slice(VISIBLE_STARTERS));
  }

  get hasStarters() {
    return this.starterFragments.length > 0;
  }

  get hasMoreStarters() {
    return this.moreStarters.length > 0;
  }

  get moreExpanded() {
    return this.showAllStarters ? "true" : "false";
  }

  get moreLabel() {
    return this.showAllStarters ? "Fewer starters" : "More starters";
  }

  get titleClass() {
    const base = "section-heading section-heading-panel testimonial-title";
    return this.showForm ? `${base} testimonial-title_lede` : base;
  }

  get showForm() {
    return !this.isSent;
  }

  // Each box says how much of its limit is used, and warns once it is close.
  get nameLimit() {
    return limitState(this.form.authorName, MAX_NAME_LENGTH);
  }

  get titleLimit() {
    return limitState(this.form.authorTitle, MAX_TITLE_LENGTH);
  }

  get ownWordsLimit() {
    return limitState(this.form.ownWords, MAX_OWN_WORDS_LENGTH);
  }

  get authorNameError() {
    return this.errors.authorName || "";
  }
  get authorTitleError() {
    return this.errors.authorTitle || "";
  }
  get relationshipError() {
    return this.errors.relationship || "";
  }
  get ownWordsError() {
    return this.errors.ownWords || "";
  }
  get ownWordsInvalid() {
    return this.errors.ownWords ? "true" : undefined;
  }
  get authorNameInvalid() {
    return this.errors.authorName ? "true" : undefined;
  }
  get authorTitleInvalid() {
    return this.errors.authorTitle ? "true" : undefined;
  }
  get relationshipInvalid() {
    return this.errors.relationship ? "true" : undefined;
  }

  /**
   * The message for each field that fails. A field that passes has no entry.
   * @returns {object} field name to message
   */
  validate() {
    const errors = {};
    const name = this.form.authorName.trim();
    if (!name.length) {
      errors.authorName = FIELD_ERRORS.authorName;
    } else if (name.length > MAX_NAME_LENGTH) {
      errors.authorName = FIELD_ERRORS.authorNameLong;
    }
    if (this.form.authorTitle.trim().length > MAX_TITLE_LENGTH) {
      errors.authorTitle = FIELD_ERRORS.authorTitle;
    }
    if (!RELATIONSHIPS.includes(this.form.relationship)) {
      errors.relationship = FIELD_ERRORS.relationship;
    }
    const words = this.form.ownWords.trim();
    if (!words.length) {
      errors.ownWords = FIELD_ERRORS.ownWords;
    } else if (words.length > MAX_OWN_WORDS_LENGTH) {
      errors.ownWords = FIELD_ERRORS.ownWordsLong;
    }
    return errors;
  }

  // The button is off only while a send is in flight. Anything else is answered on submit.
  get isSubmitDisabled() {
    return this.isSubmitting || this.paused;
  }

  // While a send is in flight the button says it is unavailable but stays focusable, so a
  // keyboard user keeps their place when the server refuses the review. handleSubmit ignores
  // a second press. The disabled attribute is kept for the paused form only.
  get submitAriaDisabled() {
    return this.isSubmitting ? "true" : undefined;
  }

  // A paused form is described by the note at its top, which says why every control is off.
  get formDescription() {
    return this.paused ? "paused-note" : undefined;
  }

  get submitLabel() {
    return this.isSubmitting ? "Sending" : "Send my review";
  }

  handleInput(event) {
    const field = event.target.name;
    this.form = { ...this.form, [field]: event.target.value };
    this.serverError = "";
    // A message goes as soon as its field is touched.
    this.errors = without(this.errors, field);
  }

  /**
   * Leaving a text box checks that box alone, so an empty name or a review over its limit is
   * named at once, and handleInput clears the message once the value is valid. Send still
   * checks every field. A blur caused by a press on Send is skipped.
   * @param {FocusEvent} event the blur event
   */
  handleBlur(event) {
    const field = event.target.name;
    if (!["authorName", "authorTitle", "ownWords"].includes(field)) {
      return;
    }
    const target = event.relatedTarget;
    if (target && target.dataset && target.dataset.id === "submit") {
      return;
    }
    const message = this.validate()[field];
    this.errors = message
      ? { ...this.errors, [field]: message }
      : without(this.errors, field);
  }

  // The tone changes which starters show. Words already in the box stay, because they are
  // the reviewer's now.
  handleVibeChange(event) {
    if (this.paused) {
      return;
    }
    const vibeMode = event.target.value;
    if (!VIBES.includes(vibeMode) || vibeMode === this.form.vibeMode) {
      return;
    }
    this.form = { ...this.form, vibeMode };
    this.showAllStarters = false;
    this.starterAnnouncement = `${vibeMode} starters are showing.`;
  }

  handleMoreStarters() {
    this.showAllStarters = !this.showAllStarters;
  }

  // The browser reveals the folded starters when find in page lands on one.
  handleBeforeMatch() {
    this.showAllStarters = true;
  }

  /**
   * A starter adds its text to the review, or takes it out again when it is already there.
   * Either way focus moves into the box with the cursor at the end, and a polite line says
   * what happened. Nothing is added past the limit.
   * @param {Event} event the click on a starter
   */
  handleStarter(event) {
    if (this.paused) {
      return;
    }
    const id = event.currentTarget.dataset.id;
    const fragment = this.fragments.find((f) => f.id === id);
    if (!fragment) {
      return;
    }
    const text = starterText(fragment);
    const current = this.form.ownWords;
    let next;
    let said;
    if (current.includes(text)) {
      next = removeStarter(current, text);
      said = "Removed from your review.";
    } else {
      next = addStarter(current, text);
      said = "Added to your review.";
      if (next.length > MAX_OWN_WORDS_LENGTH) {
        this.starterAnnouncement = `That starter does not fit. Your review can hold ${MAX_OWN_WORDS_LENGTH} characters.`;
        return;
      }
    }
    this.form = { ...this.form, ownWords: next };
    this.errors = without(this.errors, "ownWords");
    this.serverError = "";
    this.starterAnnouncement = said;
    this.focusReview = true;
  }

  focusField(name) {
    const field = name && this.template.querySelector(`[name="${name}"]`);
    if (field) {
      field.focus();
    }
  }

  /**
   * Focus waits for the render that shows the messages, so the first invalid field already
   * carries aria-invalid and its message when a screen reader announces it. When that field's
   * message is already on the page, nothing new renders, so focus moves at once.
   * @param {object} errors field name to message, as validate returns it
   */
  focusFirstInvalid(errors) {
    const name = FIELD_ORDER.find((field) => errors[field]);
    if (!name) {
      return;
    }
    if (this.errors[name] === errors[name]) {
      this.focusField(name);
      return;
    }
    this.focusInvalid = name;
  }

  async handleSubmit(event) {
    event.preventDefault();
    if (this.paused || this.isSubmitDisabled) {
      return;
    }
    this.serverError = "";
    const errors = this.validate();
    if (Object.keys(errors).length) {
      this.focusFirstInvalid(errors);
      this.errors = errors;
      return;
    }
    this.errors = errors;
    this.isSubmitting = true;
    const vibe = this.form.vibeMode;
    const title = this.form.authorTitle.trim();
    try {
      await submitOwnTestimonial({
        authorName: this.form.authorName.trim(),
        authorTitle: title.length ? title : null,
        relationship: this.form.relationship,
        vibeMode: this.form.vibeMode,
        ownWords: this.form.ownWords.trim(),
        website: this.form.website.length ? this.form.website : null,
        elapsedMs: Date.now() - this.startedAt
      });
      this.form = emptyForm();
      this.starterAnnouncement = "";
      this.isSent = true;
      // The form leaves the page, so focus moves to the thanks once it has rendered.
      this.focusSuccess = true;
      trackEvent(EVENTS.TESTIMONIAL_SUBMITTED, { vibe, outcome: "accepted" });
    } catch (error) {
      this.serverError = errorMessage(error);
      trackEvent(EVENTS.TESTIMONIAL_SUBMITTED, {
        vibe,
        outcome:
          this.serverError === RATE_LIMITED_TEXT ? "rate_limited" : "invalid"
      });
    } finally {
      this.isSubmitting = false;
    }
  }
}
