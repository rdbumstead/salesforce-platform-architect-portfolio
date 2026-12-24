/**
 * @description       : The "View source" control. Placed once near
 *                      a showcase component's heading with a fixed source key. By default it is
 *                      the small </> button, named "View source" and then what it shows the
 *                      source of, as in "View source: Case studies", so the buttons on one page
 *                      differ. A label or variant="text" draws the name as text instead. It reads the
 *                      component's files from SourceController.getSourceFiles, which serves a
 *                      cache only, and renders nothing when the key is unknown or the cache is
 *                      empty. Pressed, it opens a native modal dialog in the top layer, with
 *                      the page behind it inert, one tab per file, the file in c-code-viewer
 *                      and its GitHub link. Each tab shows the file label and, under it, a
 *                      type tag worked out from the file's path by describeFile: LWC HTML,
 *                      LWC JavaScript, LWC API module (a JavaScript file with no HTML
 *                      template beside it), LWC CSS, Apex class or Apex trigger. A line
 *                      above the code names the component (c-footer), the API module import
 *                      (c/graphEngine) or the Apex class. Tabs keep the order the cache
 *                      gives them, so files of one component share a name. The panel also
 *                      links "How it's built" to the matching Technical Guide section for
 *                      the keys in GUIDE_SECTIONS. Focus moves into the dialog, Tab stays
 *                      inside it, and Escape or Close returns focus to the button. Opening sends
 *                      view_source_opened with the source key, and choosing another file sends
 *                      view_source_file_selected with the key and the file's label.
 *                      c/codeViewer is fetched with a dynamic import the first time the dialog
 *                      opens, so a page with the button does not load the viewer up front.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @trailhead         : https://www.salesforce.com/trailblazer/rbumstead
 * @Created           : 10/23/2026
 **/
import { LightningElement, api, wire } from "lwc";
import getSourceFiles from "@salesforce/apex/SourceController.getSourceFiles";
import { trackEvent, EVENTS } from "c/analyticsService";
import { localLabel, utcLabel } from "c/siteHost";

/** Dialog headings for the fixed keys. Any other key shows the key itself. */
export const COMPONENT_LABELS = Object.freeze({
  skillNetwork: "Skill network",
  schemaVisualizer: "Schema visualizer",
  decisionMatrix: "Decision matrix",
  apiTester: "API Lab",
  resumeBuilder: "Resume builder",
  roadmapViewer: "Roadmap viewer",
  footer: "Footer",
  coverLetterGenerator: "Cover letter generator",
  siteAnalytics: "Site analytics",
  heroBanner: "Home hero",
  caseStudyGrid: "Case studies",
  careerLine: "Work timeline",
  credentialsBand: "Education and certifications"
});

/** Technical Guide section ids, one per source key. A key not listed gets no guide link. */
export const GUIDE_SECTIONS = Object.freeze({
  skillNetwork: "2-1-c-skill-network-visualization",
  resumeBuilder: "2-2-c-resume-builder-resume-generation",
  schemaVisualizer: "2-4-c-schema-visualizer-dynamic-erd-visualizer",
  footer: "2-6-c-footer-glass-box-telemetry",
  siteAnalytics: "2-8-analytics-instrumentation-ga4",
  decisionMatrix: "2-10-project-asset-gallery-and-decision-matrix",
  apiTester: "2-15-api-lab-and-api-reference",
  roadmapViewer: "1-2-jira-integration-roadmap",
  coverLetterGenerator: "2-22-the-cover-letter-page-and-pdf",
  heroBanner: "2-12-home-page",
  caseStudyGrid: "2-12-home-page",
  careerLine: "2-12-home-page",
  credentialsBand: "2-12-home-page"
});

const LWC_PATH = /\/lwc\/([^/]+)\/([^/]+)$/;

/** resumeBuilder becomes resume-builder. */
function toKebab(folder) {
  return folder.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase();
}

/**
 * Works out what a file is from its repository path. allPaths is every path in the dialog,
 * used to tell LWC JavaScript from an API module (no HTML template in its folder).
 * Returns { tag, name, line }, all empty for a path that is none of the known kinds.
 */
export function describeFile(path, allPaths = []) {
  const none = { tag: "", name: "", line: "" };
  if (typeof path !== "string" || !path) {
    return none;
  }
  const lwc = LWC_PATH.exec(path);
  if (lwc) {
    const folder = lwc[1];
    const file = lwc[2];
    const component = `c-${toKebab(folder)}`;
    const entry = (tag) => ({
      tag,
      name: component,
      line: `Component ${component}`
    });
    if (file.endsWith(".html")) {
      return entry("LWC · HTML");
    }
    if (file.endsWith(".css")) {
      return entry("LWC · CSS");
    }
    if (file.endsWith(".js")) {
      const hasTemplate = (allPaths || []).some((other) => {
        const match = LWC_PATH.exec(other || "");
        return match && match[1] === folder && match[2].endsWith(".html");
      });
      if (hasTemplate) {
        return entry("LWC · JavaScript");
      }
      const specifier = `c/${folder}`;
      return {
        tag: "LWC · API module",
        name: specifier,
        line: `API module ${specifier}`
      };
    }
    return none;
  }
  const base = path.split("/").pop();
  if (base.endsWith(".cls")) {
    const name = base.slice(0, -4);
    return { tag: "Apex class", name, line: `Apex class ${name}` };
  }
  if (base.endsWith(".trigger")) {
    const name = base.slice(0, -8);
    return { tag: "Apex trigger", name, line: `Apex trigger ${name}` };
  }
  return none;
}

export default class ViewSource extends LightningElement {
  @api sourceKey;
  /** Text on the opening button. Blank gives "View source". */
  @api label;
  /**
   * How the button looks. The default draws the </> mark, with the button's name still in the
   * markup for a screen reader. "text" draws the name as a quiet text button. A button with a
   * label of its own is always drawn as text, because the mark could not tell two apart.
   */
  @api variant;
  /**
   * What this button shows the source of, for example "Case studies", so several buttons on one
   * page have different names. Blank uses the component's entry in COMPONENT_LABELS. It goes
   * after the visible text in the button's name, so a voice command that says the visible text
   * still finds the button.
   */
  @api sourceName;

  files = [];
  isOpen = false;
  selectedIndex = 0;
  focusOnRender;
  /** The code viewer's class once its code has arrived. */
  viewerConstructor;
  viewerLoading = false;
  viewerFailed = false;

  @wire(getSourceFiles, { sourceKey: "$sourceKey" })
  wiredFiles({ data, error }) {
    if (data && !error) {
      this.files = data.filter(
        (file) => file && typeof file.content === "string"
      );
    } else {
      this.files = [];
    }
    if (!this.files.length) {
      this.isOpen = false;
    }
  }

  get buttonLabel() {
    return (this.label || "").trim() || "View source";
  }

  /**
   * The button's full name: the visible text, then what it shows the source of, as in
   * "View source: Case studies". With nothing to add, or when the visible text already says it,
   * the visible text alone.
   */
  get accessibleName() {
    const name =
      (this.sourceName || "").trim() || COMPONENT_LABELS[this.sourceKey] || "";
    const visible = this.buttonLabel;
    if (!name || visible.toLowerCase().includes(name.toLowerCase())) {
      return visible;
    }
    return `${visible}: ${name}`;
  }

  get isIcon() {
    return this.variant !== "text" && !(this.label || "").trim();
  }

  get buttonClass() {
    return this.isIcon
      ? "nc-button nc-button_ghost view-source-button icon-button"
      : "nc-button nc-button_ghost view-source-button";
  }

  /** The name stays in the page for a screen reader and a search, hidden from sight with the mark. */
  get labelClass() {
    return this.isIcon ? "visually-hidden" : "label";
  }

  get hasFiles() {
    return this.files.length > 0;
  }

  get heading() {
    return `Source: ${COMPONENT_LABELS[this.sourceKey] || this.sourceKey}`;
  }

  get allPaths() {
    return this.files.map((file) => file.path);
  }

  get selectedLine() {
    return this.selected
      ? describeFile(this.selected.path, this.allPaths).line
      : "";
  }

  get guideHref() {
    const id = GUIDE_SECTIONS[this.sourceKey];
    return id ? `/portfolio/docs?doc=technical-guide#${id}` : "";
  }

  get tabs() {
    return this.files.map((file, index) => {
      const selected = index === this.selectedIndex;
      return {
        key: file.path,
        index,
        label: file.label,
        tag: describeFile(file.path, this.allPaths).tag,
        selected: selected ? "true" : "false",
        tabIndex: selected ? "0" : "-1",
        className: "nc-tab tab"
      };
    });
  }

  get selected() {
    return this.files[this.selectedIndex] || this.files[0];
  }

  get selectedLabel() {
    return this.selected ? this.selected.label : "";
  }

  get githubLabel() {
    return `Open ${this.selectedLabel} on GitHub (opens in a new tab)`;
  }

  get panelLabel() {
    return `${this.selectedLabel} source`;
  }

  /** The cache's fetch time as a Date, or null when it is missing or unreadable. */
  get fetchedDate() {
    const value = this.selected && this.selected.fetchedAt;
    if (!value) {
      return null;
    }
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  }

  get fetchedIso() {
    return this.fetchedDate ? this.fetchedDate.toISOString() : "";
  }

  /** The site's one stamp format, in the visitor's own zone with the zone shown. */
  get fetchedText() {
    const date = this.fetchedDate;
    return date
      ? localLabel(date.toISOString()) || utcLabel(date.toISOString())
      : "";
  }

  get hasGithubLink() {
    return Boolean(this.selected && this.selected.htmlUrl);
  }

  get isTruncated() {
    return Boolean(this.selected && this.selected.truncated);
  }

  handleOpen() {
    this.selectedIndex = 0;
    this.isOpen = true;
    this.focusOnRender = ".dialog-heading";
    trackEvent(EVENTS.VIEW_SOURCE_OPENED, { source_key: this.sourceKey });
    this.loadViewer();
  }

  /**
   * Fetches c/codeViewer the first time the dialog opens, and again on the next opening if it
   * failed. The import is literal and the bundle declares lightning__dynamicComponent, as
   * c-data-source does for c/schemaVisualizer.
   */
  async loadViewer() {
    if (this.viewerConstructor || this.viewerLoading) {
      return;
    }
    this.viewerLoading = true;
    this.viewerFailed = false;
    try {
      const { default: viewer } = await import("c/codeViewer");
      this.viewerConstructor = viewer;
    } catch {
      this.viewerFailed = true;
    }
    this.viewerLoading = false;
  }

  handleClose() {
    // isOpen goes false first, so the focusout that close() fires is not pulled back.
    this.isOpen = false;
    this.focusOnRender = ".view-source-button";
    const dialog = this.template.querySelector("dialog");
    if (dialog && dialog.open && typeof dialog.close === "function") {
      dialog.close();
    }
  }

  /** The browser's own Escape on a modal dialog: close it our way so focus returns. */
  handleCancel(event) {
    event.preventDefault();
    this.handleClose();
  }

  /** A click on the dialog element itself, outside its body, is a click on the backdrop. */
  handleDialogClick(event) {
    if (event.target === event.currentTarget) {
      this.handleClose();
    }
  }

  /**
   * Shows the dialog in the browser's top layer, above the sticky header and every
   * stacking context of the page, with the page behind it inert.
   */
  showDialog() {
    const dialog = this.template.querySelector("dialog");
    if (!dialog || dialog.open) {
      return;
    }
    if (typeof dialog.showModal === "function") {
      dialog.showModal();
    } else {
      dialog.setAttribute("open", "");
    }
  }

  renderedCallback() {
    if (this.isOpen) {
      this.showDialog();
    }
    if (!this.focusOnRender) {
      return;
    }
    const target = this.template.querySelector(this.focusOnRender);
    this.focusOnRender = undefined;
    if (target) {
      target.focus();
    }
  }

  selectTab(index, moveFocus) {
    const count = this.files.length;
    if (!count) {
      return;
    }
    const previous = this.selectedIndex;
    this.selectedIndex = (index + count) % count;
    if (moveFocus) {
      this.focusOnRender = `.tab[data-index="${this.selectedIndex}"]`;
    }
    if (this.selectedIndex !== previous) {
      trackEvent(EVENTS.VIEW_SOURCE_FILE_SELECTED, {
        source_key: this.sourceKey,
        file_label: this.selectedLabel
      });
    }
  }

  handleTabClick(event) {
    this.selectTab(Number(event.currentTarget.dataset.index), false);
  }

  /** Arrow keys, Home and End move between tabs (the ARIA tabs pattern). */
  handleTabKeydown(event) {
    const current = this.selectedIndex;
    const moves = {
      ArrowRight: current + 1,
      ArrowLeft: current - 1,
      Home: 0,
      End: this.files.length - 1
    };
    if (event.key in moves) {
      event.preventDefault();
      this.selectTab(moves[event.key], true);
    }
  }

  /**
   * Catches focus leaving the open dialog by any route the key handler cannot see, such as
   * WebKit's Tab moving from the last stop to the page itself (no related target), and
   * brings it back to the first stop.
   */
  handleDialogFocusOut(event) {
    const dialog = this.template.querySelector("dialog");
    const next = event.relatedTarget;
    if (!this.isOpen || !dialog || (next && dialog.contains(next))) {
      return;
    }
    const first = this.template.querySelector(".close-button");
    if (first) {
      first.focus();
    }
  }

  /** Escape closes. Tab and Shift+Tab wrap between the first and last stops. */
  handleDialogKeydown(event) {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      this.handleClose();
      return;
    }
    if (event.key !== "Tab") {
      return;
    }
    const first = this.template.querySelector(".close-button");
    const last = this.template.querySelector(".github-link") || first;
    const active = this.template.activeElement;
    const heading = this.template.querySelector(".dialog-heading");
    if (event.shiftKey && (active === first || active === heading)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  }
}
