/**
 * @description       : Resume builder for the portfolio site. Reads the resume for the chosen
 *                      persona from ResumeController.getResume, previews it on white paper in
 *                      both themes, and exports the same content as a text PDF or as plain text
 *                      copied to the clipboard. The preview and the PDF read one layout spec
 *                      (resumeLayout.js). jsPDF and the two Inter TTF files load only on the first
 *                      download, through c/documentPdf, which the cover letter shares. When the
 *                      fonts cannot be fetched the PDF is still written, in the spec's fallback
 *                      font. A failed load says what happened in a plain sentence and never
 *                      shows the empty state, which is kept for a persona with no content.
 *                      When the visitor picks another focus, the paper fades back in from a
 *                      quarter of its strength as the new resume arrives, only while the system
 *                      allows motion (c/motionPreference). The text never waits on the fade.
 *                      The settings take an optional phone number for this copy. It lives in
 *                      this component's memory only, so it reaches the preview, the PDF and the
 *                      copied text and is never stored, sent to a server or added to analytics.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @trailhead         : https://www.salesforce.com/trailblazer/rbumstead
 * @Created           : 12/26/2025
 **/
import { LightningElement, wire } from "lwc";
import getResume from "@salesforce/apex/ResumeController.getResume";
import { trackEvent, EVENTS } from "c/analyticsService";
import { isReduced, onMotionChange } from "c/motionPreference";
import { createPdfLoader } from "c/documentPdf";
import {
  buildViewModel,
  buildLines,
  phoneText,
  PHONE_MAX,
  toAtsText,
  writePdf,
  pdfFileName,
  pdfTitle
} from "./resumeFormat";
import { RESUME_LAYOUT, previewStyle } from "./resumeLayout";

const DEFAULT_PERSONA = "Architect";

// The static site serves one plain HTML page per focus under this path.
export const TEXT_VERSION_PATH = "/resume/text/";

const PERSONA_OPTIONS = [
  { label: "Salesforce Engineer", value: "Engineer" },
  { label: "Platform Architect", value: "Architect" },
  { label: "Solution Consultant", value: "Consultant" }
];

const PAPER_STYLE = previewStyle(RESUME_LAYOUT);

/** Shown when a failed request carries no message a visitor can use. */
export const NO_ANSWER_MESSAGE =
  "The server did not send an answer. Check your connection and try again.";

/** Shown when the call returned without a resume, which only a failed request does. */
export const NO_RESUME_MESSAGE =
  "The server sent back no resume. Try again in a moment.";

/** Under the phone box: where the number goes, and what happens to it. */
export const PHONE_HINT =
  "Added to the copy you make here. It is not saved or sent anywhere.";

/** Under the phone box when what was typed is too short to print. */
export const PHONE_SHORT =
  "This is too short to be a phone number, so it is not on the resume.";

/** Under the phone box while the header is off. */
export const PHONE_NO_HEADER =
  "Turn on the header and summary to add a phone number.";

// The platform's own text when a request fails before a reply can be read.
const RAW_PLATFORM_MESSAGE = /failed to get error from response/i;

/**
 * A plain sentence for an error: the controller's message when it sent one, otherwise a
 * sentence that says what happened in place of the platform's raw text.
 * @param {object} error the wire or call error
 * @param {string} fallback the sentence for an error with no usable message
 * @returns {string} the message to show
 */
export function reduceError(error, fallback = NO_ANSWER_MESSAGE) {
  if (!error) {
    return "";
  }
  let message = "";
  if (Array.isArray(error.body)) {
    message = error.body
      .map((entry) => entry && entry.message)
      .filter((text) => text)
      .join(", ");
  } else if (error.body && typeof error.body.message === "string") {
    message = error.body.message;
  } else if (typeof error.message === "string") {
    message = error.message;
  }
  message = message.trim();
  if (!message || RAW_PLATFORM_MESSAGE.test(message)) {
    return fallback;
  }
  return message;
}

/** An address ending in this asks for the PDF as soon as the resume has loaded. */
export const DOWNLOAD_HASH = "#download";

export default class ResumeBuilder extends LightningElement {
  selectedPersona = DEFAULT_PERSONA;
  includeHeader = true;
  includeSkills = true;
  // What was typed in the phone box. It never leaves this component except into the copy.
  phone = "";
  phoneInvalid = false;
  phoneMax = PHONE_MAX;

  resume;
  errorMessage = "";
  isLoading = true;
  isGenerating = false;
  exportMessage = "";
  exportError = "";

  pdfLoader = createPdfLoader(this, RESUME_LAYOUT);

  personaOptions = PERSONA_OPTIONS;
  paperStyle = PAPER_STYLE;
  // How many times the paper has faded in after a focus change. The odd or even count picks
  // one of two identical fade classes, so the fade starts again on each change.
  fades = 0;
  focusChanged = false;
  motionOn = false;
  /** True until the PDF asked for by the page's address has been made. */
  downloadAsked = false;
  _offMotion;

  connectedCallback() {
    this.downloadAsked = window.location.hash === DOWNLOAD_HASH;
    this.motionOn = !isReduced();
    this._offMotion = onMotionChange((reduced) => {
      this.motionOn = !reduced;
    });
  }

  disconnectedCallback() {
    if (this._offMotion) {
      this._offMotion();
      this._offMotion = undefined;
    }
  }

  /**
   * The home page's Download resume link ends in #download. The PDF is then made once, as soon
   * as the resume has loaded, and the hash is dropped so a reload does not make it again.
   */
  renderedCallback() {
    if (!this.downloadAsked || !this.hasContent) {
      return;
    }
    this.downloadAsked = false;
    const { pathname, search } = window.location;
    window.history.replaceState(
      window.history.state,
      "",
      `${pathname}${search}`
    );
    this.handleDownload();
  }

  get paperClass() {
    if (!this.motionOn || this.fades === 0) {
      return "preview-paper";
    }
    return this.fades % 2
      ? "preview-paper paper-fade-a"
      : "preview-paper paper-fade-b";
  }

  @wire(getResume, { persona: "$selectedPersona" })
  wiredResume({ data, error }) {
    if (data === null) {
      // getResume always answers with a resume, so no resume means the request failed. Say
      // so, rather than show the empty state as if the persona had no content.
      this.resume = undefined;
      this.errorMessage = NO_RESUME_MESSAGE;
      this.isLoading = false;
    } else if (data !== undefined) {
      this.resume = data;
      this.errorMessage = "";
      this.isLoading = false;
      if (this.focusChanged) {
        this.focusChanged = false;
        this.fades += 1;
      }
    } else if (error) {
      this.resume = undefined;
      this.errorMessage = reduceError(error);
      this.isLoading = false;
    }
  }

  get model() {
    return buildViewModel(this.resume, {
      includeHeader: this.includeHeader,
      includeSkills: this.includeSkills,
      phone: this.phone
    });
  }

  /** The number prints in the header, so the box is off while the header is. */
  get phoneDisabled() {
    return !this.includeHeader;
  }

  get phoneHint() {
    if (this.phoneDisabled) {
      return PHONE_NO_HEADER;
    }
    return this.phoneInvalid ? PHONE_SHORT : PHONE_HINT;
  }

  get phoneHintClass() {
    return this.phoneInvalid && !this.phoneDisabled ? "nc-error" : "nc-hint";
  }

  get hasError() {
    return !this.isLoading && Boolean(this.errorMessage);
  }

  get isEmpty() {
    if (this.isLoading || this.errorMessage) {
      return false;
    }
    const model = this.model;
    return !model || model.isEmpty;
  }

  get hasContent() {
    if (this.isLoading || this.errorMessage) {
      return false;
    }
    const model = this.model;
    return Boolean(model) && !model.isEmpty;
  }

  get exportDisabled() {
    return !this.hasContent || this.isGenerating;
  }

  get downloadLabel() {
    return this.isGenerating ? "Creating PDF..." : "Download PDF";
  }

  /** The persona options with the chosen one marked, for the native select. */
  get personaChoices() {
    return this.personaOptions.map((option) => ({
      ...option,
      selected: option.value === this.selectedPersona
    }));
  }

  /**
   * What the chosen focus shows, in words, under the settings. Every count is one the page,
   * the PDF and the text version show: the roles in Experience, the earlier roles on their one
   * line, the skills, and the certifications with any retired one counted apart. Empty while
   * there is nothing.
   */
  get printSummary() {
    const model = this.hasContent ? this.model : null;
    if (!model) {
      return "";
    }
    const plural = (count, word) => `${count} ${word}${count === 1 ? "" : "s"}`;
    const parts = [plural(model.roleCount, "role")];
    if (model.earlierRoleCount > 0) {
      parts.push(
        `${plural(model.earlierRoleCount, "earlier role")} on one line`
      );
    }
    if (model.projectCount > 0) {
      parts.push(plural(model.projectCount, "project"));
    }
    if (model.skillCount > 0) {
      parts.push(plural(model.skillCount, "skill"));
    }
    let certifications = plural(
      model.currentCertificationCount,
      "certification"
    );
    if (model.retiredCertificationCount > 0) {
      certifications += ` and ${model.retiredCertificationCount} retired`;
    }
    parts.push(certifications);
    return `This resume shows ${parts.join(", ")}.`;
  }

  /** The prerendered text page for the chosen focus, the accessible copy of the resume. */
  get textVersionUrl() {
    return `${TEXT_VERSION_PATH}${String(this.selectedPersona).toLowerCase()}`;
  }

  get textVersionLabel() {
    return `Text version of the resume for ${this.selectedPersonaLabel}`;
  }

  /** The visitor label of the chosen focus, for the PDF title. */
  get selectedPersonaLabel() {
    const option = this.personaOptions.find(
      (item) => item.value === this.selectedPersona
    );
    return option ? option.label : "";
  }

  handlePersonaChange(event) {
    const value = event.target.value;
    if (!value || value === this.selectedPersona) {
      return;
    }
    this.isLoading = true;
    this.errorMessage = "";
    this.exportMessage = "";
    this.exportError = "";
    this.focusChanged = true;
    this.selectedPersona = value;
  }

  handlePhoneInput(event) {
    this.phone = event.target.value;
    // The warning waits until the visitor leaves the box, and clears as soon as it is fixed.
    if (phoneText(this.phone) || !this.phone.trim()) {
      this.phoneInvalid = false;
    }
  }

  handlePhoneChange(event) {
    this.phone = event.target.value;
    this.phoneInvalid = this.phone.trim() !== "" && !phoneText(this.phone);
  }

  handleToggle(event) {
    const field = event.target.dataset.field;
    if (field === "includeHeader" || field === "includeSkills") {
      this[field] = event.target.checked;
    }
  }

  async handleDownload() {
    if (this.exportDisabled) {
      return;
    }
    this.isGenerating = true;
    this.exportMessage = "";
    this.exportError = "";
    try {
      const { doc, family } = await this.pdfLoader.createDocument();
      writePdf(doc, this.model, {
        family,
        tagged: true,
        title: pdfTitle(this.model, this.selectedPersonaLabel)
      });
      doc.save(pdfFileName(this.model, this.selectedPersona));
      this.exportMessage = "PDF downloaded.";
      trackEvent(EVENTS.RESUME_DOWNLOADED, {
        persona: this.selectedPersona,
        format: "pdf"
      });
    } catch (error) {
      this.exportError = `The PDF could not be created. ${reduceError(
        error,
        "Try again."
      )}`;
    } finally {
      this.isGenerating = false;
    }
  }

  async handleCopyText() {
    if (this.exportDisabled) {
      return;
    }
    this.exportMessage = "";
    this.exportError = "";
    const text = toAtsText(buildLines(this.model));
    try {
      if (!navigator.clipboard || !navigator.clipboard.writeText) {
        throw new Error("Clipboard access is not available in this browser.");
      }
      await navigator.clipboard.writeText(text);
      this.exportMessage = "Plain text copied to the clipboard.";
      trackEvent(EVENTS.RESUME_DOWNLOADED, {
        persona: this.selectedPersona,
        format: "ats"
      });
    } catch (error) {
      this.exportError = `The text could not be copied. ${reduceError(
        error,
        "Try again."
      )}`;
    }
  }
}
