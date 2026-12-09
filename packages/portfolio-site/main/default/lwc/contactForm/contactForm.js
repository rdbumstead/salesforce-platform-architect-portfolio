/**
 * @description       : Contact form for the /contact page (ADR-031). It
 *                      sends the message to ContactFormController, which saves a Lead so the
 *                      org's Lead rules run. The send button stays focusable, and while a send
 *                      is in flight it reports itself unavailable with aria-disabled. A field left
 *                      empty or wrong shows its message on blur, which clears once the value is
 *                      valid. A send with a field missing or wrong shows a message under each
 *                      such field, then moves focus to the first once the messages have rendered. The page shows "Thanks,
 *                      check your inbox" inline in a panel that fades in and takes focus, with
 *                      no redirect. A honeypot field and the time since the form appeared
 *                      go with each message for SubmissionGuard. When the address ends in
 *                      #contact, on load or later, the form scrolls into view and its heading
 *                      takes focus, so a footer link needs to know nothing about the page.
 *                      Each submit the server answers sends contact_form_submitted with only
 *                      its outcome: accepted, rate_limited or invalid. Nothing the visitor
 *                      typed goes with it.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @trailhead         : https://www.salesforce.com/trailblazer/rbumstead
 * @Created           : 10/23/2026
 **/
import { LightningElement, api } from "lwc";
import submitContact from "@salesforce/apex/ContactFormController.submitContact";
// The daily cap message has one copy, the Contact_Form_Daily_Cap custom label in the
// package's labels folder. ContactFormController throws it as System.Label, Salesforce hands
// it to this import, and the static build reads the same labels file at build time. A test
// mocks this import with the value it reads from that file. The text never needs a second
// copy here, so the analytics outcome below cannot drift from what the server sends.
import DAILY_CAP_LABEL from "@salesforce/label/c.Contact_Form_Daily_Cap";
import { trackEvent, EVENTS } from "c/analyticsService";

// Limits mirror ContactFormController. The server stays the authority.
export const MAX_FIRST_NAME = 40;
export const MAX_LAST_NAME = 80;
export const MAX_EMAIL = 80;
export const MAX_COMPANY = 255;
export const MAX_MESSAGE = 2000;
export const CONTACT_HASH = "#contact";
export const EMAIL_PATTERN =
  /^[A-Za-z0-9._%+'-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/;

const FALLBACK_ERROR = "Your message could not be sent. Try again later.";
const PRIVACY_NOTE =
  "Your details go only to me, are used only to reply, and are never shared.";

// The message under each field that fails on submit.
export const FIELD_ERRORS = {
  firstName: "Enter your first name.",
  lastName: "Enter your last name.",
  emailMissing: "Enter your email address.",
  email: "Enter a valid email address, like name@example.com.",
  company: `Use ${MAX_COMPANY} characters or fewer.`,
  message: "Write a message."
};

// The order a visitor meets the fields in, so the first invalid one gets focus.
export const FIELD_ORDER = [
  "firstName",
  "lastName",
  "email",
  "company",
  "message"
];

function emptyForm() {
  return {
    firstName: "",
    lastName: "",
    email: "",
    company: "",
    message: "",
    website: ""
  };
}

export function errorMessage(error) {
  if (error && error.body && typeof error.body.message === "string") {
    return error.body.message;
  }
  return FALLBACK_ERROR;
}

/**
 * The analytics outcome of a refused submit. No part of the message itself is sent.
 * @param {string} message The message the server returned.
 * @returns {string} rate_limited for the daily cap, invalid for every other refusal.
 */
export function refusedOutcome(message) {
  return message === DAILY_CAP_LABEL ? "rate_limited" : "invalid";
}

export default class ContactForm extends LightningElement {
  @api heading = "Get in touch";
  @api intro;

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
  isSubmitting = false;
  isSent = false;
  serverError = "";
  errors = {};
  startedAt = Date.now();

  maxFirstName = MAX_FIRST_NAME;
  maxLastName = MAX_LAST_NAME;
  maxEmail = MAX_EMAIL;
  maxCompany = MAX_COMPANY;
  maxMessage = MAX_MESSAGE;
  privacyNote = PRIVACY_NOTE;
  successTitle = "Thanks, check your inbox.";
  successDetail = "I read every message and reply within two business days.";

  boundHashChange = () => this.revealIfTargeted();

  connectedCallback() {
    this.startedAt = Date.now();
    window.addEventListener("hashchange", this.boundHashChange);
    this.hashChecked = false;
  }

  disconnectedCallback() {
    window.removeEventListener("hashchange", this.boundHashChange);
  }

  renderedCallback() {
    if (!this.hashChecked) {
      this.hashChecked = true;
      this.revealIfTargeted();
    }
    if (this.focusSuccess) {
      this.focusSuccess = false;
      const success = this.template.querySelector('[data-id="success"]');
      if (success) {
        success.focus();
      }
    }
    if (this.focusInvalid) {
      const name = this.focusInvalid;
      this.focusInvalid = null;
      this.focusField(name);
    }
  }

  revealIfTargeted() {
    if (window.location.hash !== CONTACT_HASH) {
      return;
    }
    const heading = this.template.querySelector('[data-id="heading"]');
    if (!heading) {
      return;
    }
    if (typeof heading.scrollIntoView === "function") {
      heading.scrollIntoView({ block: "start" });
    }
    heading.focus();
  }

  get titleClass() {
    const base = "section-heading section-heading-panel contact-title";
    return this.intro ? `${base} contact-title_lede` : base;
  }

  get showForm() {
    return !this.isSent;
  }

  get messageCount() {
    return `${this.form.message.length} of ${MAX_MESSAGE} characters`;
  }

  get firstNameError() {
    return this.errors.firstName || "";
  }
  get lastNameError() {
    return this.errors.lastName || "";
  }
  get emailError() {
    return this.errors.email || "";
  }
  get companyError() {
    return this.errors.company || "";
  }
  get messageError() {
    return this.errors.message || "";
  }
  get firstNameInvalid() {
    return this.errors.firstName ? "true" : undefined;
  }
  get lastNameInvalid() {
    return this.errors.lastName ? "true" : undefined;
  }
  get emailInvalid() {
    return this.errors.email ? "true" : undefined;
  }
  get companyInvalid() {
    return this.errors.company ? "true" : undefined;
  }
  get messageInvalid() {
    return this.errors.message ? "true" : undefined;
  }

  /**
   * The message for each field that fails. A field that passes has no entry. The names and
   * lengths mirror ContactFormController, which stays the authority.
   * @returns {object} field name to message
   */
  validate() {
    const errors = {};
    const first = this.form.firstName.trim();
    const last = this.form.lastName.trim();
    const email = this.form.email.trim();
    if (!first.length || first.length > MAX_FIRST_NAME) {
      errors.firstName = first.length
        ? `Use ${MAX_FIRST_NAME} characters or fewer.`
        : FIELD_ERRORS.firstName;
    }
    if (!last.length || last.length > MAX_LAST_NAME) {
      errors.lastName = last.length
        ? `Use ${MAX_LAST_NAME} characters or fewer.`
        : FIELD_ERRORS.lastName;
    }
    if (!email.length) {
      errors.email = FIELD_ERRORS.emailMissing;
    } else if (email.length > MAX_EMAIL || !EMAIL_PATTERN.test(email)) {
      errors.email = FIELD_ERRORS.email;
    }
    if (this.form.company.trim().length > MAX_COMPANY) {
      errors.company = FIELD_ERRORS.company;
    }
    const message = this.form.message.trim();
    if (!message.length) {
      errors.message = FIELD_ERRORS.message;
    } else if (message.length > MAX_MESSAGE) {
      errors.message = `Use ${MAX_MESSAGE} characters or fewer.`;
    }
    return errors;
  }

  // The button is off only while a send is in flight. Anything else is answered on submit.
  get isSubmitDisabled() {
    return this.isSubmitting || this.paused;
  }

  // While a send is in flight the button says it is unavailable but stays focusable, so a
  // keyboard user keeps their place when the server refuses the message. handleSubmit ignores
  // a second press. The disabled attribute is kept for the paused form only.
  get submitAriaDisabled() {
    return this.isSubmitting ? "true" : undefined;
  }

  // A paused form is described by the note at its top, which says why every control is off.
  get formDescription() {
    return this.paused ? "paused-note" : undefined;
  }

  get submitLabel() {
    return this.isSubmitting ? "Sending" : "Send message";
  }

  handleInput(event) {
    const field = event.target.name;
    this.form = { ...this.form, [field]: event.target.value };
    this.serverError = "";
    // A message goes as soon as its field is touched.
    if (this.errors[field]) {
      const next = { ...this.errors };
      delete next[field];
      this.errors = next;
    }
  }

  /**
   * Leaving a field checks that field alone, so a bad email or an empty required field is
   * named at once and the message clears as soon as the value is valid (handleInput). The
   * other fields are left as they are, and Send still checks every one. A blur caused by a
   * press on Send is skipped, because Send is about to report all of them.
   * @param {FocusEvent} event the blur event
   */
  handleBlur(event) {
    const field = event.target.name;
    if (!FIELD_ORDER.includes(field)) {
      return;
    }
    const target = event.relatedTarget;
    if (target && target.getAttribute && target.dataset.id === "submit") {
      return;
    }
    const message = this.validate()[field];
    if (message) {
      this.errors = { ...this.errors, [field]: message };
    } else if (this.errors[field]) {
      const next = { ...this.errors };
      delete next[field];
      this.errors = next;
    }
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
    const first = this.form.firstName.trim();
    const company = this.form.company.trim();
    try {
      await submitContact({
        firstName: first,
        lastName: this.form.lastName.trim(),
        email: this.form.email.trim(),
        company: company.length ? company : null,
        message: this.form.message.trim(),
        website: this.form.website.length ? this.form.website : null,
        elapsedMs: Date.now() - this.startedAt
      });
      this.form = emptyForm();
      this.isSent = true;
      // The form and its submit button leave the page, so focus moves to the thanks.
      this.focusSuccess = true;
      trackEvent(EVENTS.CONTACT_FORM_SUBMITTED, { outcome: "accepted" });
    } catch (error) {
      this.serverError = errorMessage(error);
      trackEvent(EVENTS.CONTACT_FORM_SUBMITTED, {
        outcome: refusedOutcome(this.serverError)
      });
    } finally {
      this.isSubmitting = false;
    }
  }
}
