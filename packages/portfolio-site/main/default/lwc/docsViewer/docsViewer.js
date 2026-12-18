/**
 * @description       : The architecture docs page. Without a doc in the query string it lists
 *                      the documents SourceController.getDocs returns, in three groups: Start
 *                      here, Specifications and Decisions, which is closed until opened. With one, for example
 *                      ?doc=sas, it shows that document from the daily source cache, never
 *                      from a live GitHub call: the title, where it came from, a table of
 *                      contents and the body, which c/docsViewer's docsRenderer builds from
 *                      Marked_Library's tokens without parsing any HTML. A hash in the address
 *                      names a heading, by its slug or by the slug GitHub would give it, and the
 *                      page scrolls to that heading and moves focus to it, as the "How it's
 *                      built" links of c-data-source rely on for the Technical Guide. Contents links and
 *                      heading anchors do the same and update the address. Opening a document
 *                      sends docs_opened with its key.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @trailhead         : https://www.salesforce.com/trailblazer/rbumstead
 * @Created           : 10/24/2026
 **/
import { LightningElement, wire } from "lwc";
import { CurrentPageReference } from "lightning/navigation";
import { loadScript } from "lightning/platformResourceLoader";
import basePath from "@salesforce/community/basePath";
import MARKED_LIBRARY from "@salesforce/resourceUrl/Marked_Library";
import MERMAID_DIAGRAMS from "@salesforce/resourceUrl/Mermaid_Diagrams";
import getDocs from "@salesforce/apex/SourceController.getDocs";
import getDoc from "@salesforce/apex/SourceController.getDoc";
import getStats from "@salesforce/apex/PortfolioStatsController.getStats";
import { trackEvent, EVENTS } from "c/analyticsService";
import { REPO_URL } from "c/footer";
import { testFigures } from "c/outcomeFigures";
import { renderMarkdown } from "./docsRenderer";

const DOC_KEY_PATTERN = /^[a-z0-9-]{1,40}$/;
// Below 64em the Contents box stacks above the text instead of sitting beside it.
const STACKED_QUERY = "(max-width: 63.99em)";
const SETTLE_MS = 600;
const TITLE_SUFFIX = "Ryan Bumstead";
const ZOOM_STEP = 1.25;
const ZOOM_MIN = 0.25;
const ZOOM_MAX = 4;

let markedPromise;
let diagramsPromise;

/**
 * Reads the list of drawn diagrams from the Mermaid_Diagrams static resource once per page.
 * The list maps a source hash to its text alternative. Any failure, including a resource with
 * no list, resolves to no drawings, so every Mermaid block shows its source.
 * @returns {Promise<object>} the hash to { alt } map
 */
export function loadDiagrams() {
  if (!diagramsPromise) {
    diagramsPromise = (
      typeof fetch === "function"
        ? fetch(`${MERMAID_DIAGRAMS}/manifest.json`, {
            credentials: "same-origin"
          })
        : Promise.reject(new Error("no fetch"))
    )
      .then((response) => {
        if (!response || !response.ok) {
          throw new Error("no diagram list");
        }
        return response.json();
      })
      .then((body) => {
        return body && typeof body.diagrams === "object" ? body.diagrams : {};
      })
      .catch(() => ({}));
  }
  return diagramsPromise;
}

/** Forgets the list of drawings, so the next call reads it again. For tests. */
export function resetDiagrams() {
  diagramsPromise = undefined;
}

/**
 * The width a drawing is meant to be shown at, read from its viewBox, else its max-width style.
 * The drawings carry a width of 100%, so the browser gives them no size of their own. Null when
 * the file cannot be read or names neither.
 * @param {string} src the drawing's address
 * @returns {Promise<number|null>} the width in pixels
 */
export function drawingWidth(src) {
  if (typeof fetch !== "function") {
    return Promise.resolve(null);
  }
  return fetch(src, { credentials: "same-origin" })
    .then((response) => (response && response.ok ? response.text() : ""))
    .then((text) => {
      const box =
        /viewBox="\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+[\d.]+\s*"/.exec(
          text
        );
      const style = /max-width:\s*([\d.]+)px/.exec(text);
      const width = Number((box && box[1]) || (style && style[1]));
      return width > 0 ? width : null;
    })
    .catch(() => null);
}

/** "dark" or "light": the site's data-theme on the page, else the visitor's system setting. */
export function activeTheme() {
  try {
    const set = document.documentElement.getAttribute("data-theme");
    if (set === "dark" || set === "light") {
      return set;
    }
    return window.matchMedia("(prefers-color-scheme: dark)").matches
      ? "dark"
      : "light";
  } catch {
    return "light";
  }
}

/**
 * Loads Marked_Library once per page. A failed load is not cached, so a later call can try
 * again.
 * @param {LightningElement} component the calling component, passed to loadScript
 * @returns {Promise<object>} resolves to window.marked
 */
export function loadMarked(component) {
  if (!markedPromise) {
    markedPromise = loadScript(component, MARKED_LIBRARY)
      .then(() => {
        const marked = window.marked;
        if (!marked || typeof marked.lexer !== "function") {
          throw new Error(
            "Marked_Library loaded but no marked.lexer was found"
          );
        }
        return marked;
      })
      .catch((error) => {
        markedPromise = undefined;
        throw error;
      });
  }
  return markedPromise;
}

/** The doc key from a page reference's state or the address, or "" for the list. */
export function docKeyFrom(pageRef, search) {
  let value = pageRef && pageRef.state ? pageRef.state.doc : undefined;
  if (value === undefined && typeof search === "string") {
    value = new URLSearchParams(search).get("doc");
  }
  const key = String(value ?? "")
    .trim()
    .toLowerCase();
  return DOC_KEY_PATTERN.test(key) ? key : "";
}

/** Short badges for the guides, whose keys are too long to read as one. */
const SHORT_BADGES = new Map([
  ["executive-overview", "OVERVIEW"],
  ["program-charter", "CHARTER"],
  ["guardrails", "GUARDRAILS"],
  ["technical-guide", "TECH GUIDE"]
]);

/**
 * The badge for a list row: "ADR-027" for adr-027, "SAS" for sas, "OVERVIEW" for
 * executive-overview. Any other key is shown upper cased.
 */
export function badgeFor(key) {
  const value = String(key || "");
  return SHORT_BADGES.get(value) || value.toUpperCase();
}

/** The three groups of the list, in the order shown. */
export const DOC_GROUPS = Object.freeze([
  { key: "start", label: "Start here", open: true },
  { key: "specifications", label: "Specifications", open: true },
  { key: "decisions", label: "Decisions", open: false }
]);
const START_KEYS = new Set(["executive-overview", "program-charter"]);

/**
 * The group a document belongs to: the architecture decision records are Decisions, the
 * executive overview and the program charter are Start here, and every other document is a
 * Specification, so a document added later is listed without a code change.
 * @param {string} key the doc key, for example adr-027 or sas
 * @returns {string} start, specifications or decisions
 */
export function groupFor(key) {
  const value = String(key || "");
  if (/^adr-/.test(value)) {
    return "decisions";
  }
  return START_KEYS.has(value) ? "start" : "specifications";
}

function docsPath() {
  return `${basePath || ""}/docs`;
}

export function docHref(key, hash) {
  return `${docsPath()}?doc=${encodeURIComponent(key)}${hash ? `#${hash}` : ""}`;
}

function isStacked() {
  try {
    return window.matchMedia(STACKED_QUERY).matches;
  } catch {
    return false;
  }
}

export default class DocsViewer extends LightningElement {
  docKey = "";
  docs = [];
  docsLoaded = false;
  doc;
  docLoaded = false;
  docError = false;
  renderError = false;
  title = "";
  headings = [];
  aliases = new Map();
  marked;
  diagrams;
  tocOpen = true;
  // The full size view of a diagram. Zoom is a multiple of the drawing's own width, and fit
  // shows it at the width of the window instead.
  dialogHash = "";
  dialogLabel = "";
  dialogWidth = 0;
  dialogZoom = 1;
  dialogFit = false;
  // Which closed-by-default groups the visitor has opened. A closed group draws no rows, so
  // a link nobody can reach is never in the page.
  openedGroups = {};

  // What the live region says. Empty until the visitor moves between the list and a document.
  announcement = "";

  _painted = null;
  _wireSeen = false;
  _focusPending = false;
  _pendingHash = null;
  _trackedKey = null;
  _onPopState;
  _themeObserver;
  _themeQuery;
  _onThemeChange;
  _baseTitle;
  _opener;
  _dialogFocusPending = false;
  _onResize;
  _scrollTarget;

  @wire(CurrentPageReference)
  wiredPageRef(pageRef) {
    // The first reading is the page load, which moves no focus and says nothing.
    const navigated = this._wireSeen;
    this._wireSeen = true;
    this.setDocKey(docKeyFrom(pageRef, window.location.search), navigated);
  }

  @wire(getDocs)
  wiredDocs({ data, error }) {
    this.docs = data && !error ? data.filter((d) => d && d.key) : [];
    this.docsLoaded = Boolean(data || error);
    // The list maps links between documents, so a document already shown is built again,
    // and the heading the address names is found again after it.
    if (this._painted) {
      this._pendingHash = this._pendingHash || this.currentHash();
    }
    this._painted = null;
    this.paint();
  }

  // The last deploy's test figures for a figure marker in a document. They stay empty until the
  // read returns, and the document is drawn again when it does.
  figures = {};
  @wire(getStats)
  wiredStats({ data, error }) {
    this.figures = data && !error ? testFigures(data) : {};
    this._painted = null;
    this.paint();
  }

  @wire(getDoc, { docKey: "$docKey" })
  wiredDoc({ data, error }) {
    if (!this.docKey) {
      return;
    }
    this.doc = data && !error ? data : undefined;
    this.docLoaded = data !== undefined || Boolean(error);
    this.docError = Boolean(error) || (this.docLoaded && !data);
    this._painted = null;
    this._pendingHash = this.currentHash();
  }

  connectedCallback() {
    this.tocOpen = !isStacked();
    this._baseTitle = document.title;
    this._onResize = () => this.refreshScrollCues();
    window.addEventListener("resize", this._onResize);
    this._onPopState = () => {
      this.setDocKey(docKeyFrom(null, window.location.search), true);
      this._pendingHash = this.currentHash();
      this.scrollToPending();
    };
    window.addEventListener("popstate", this._onPopState);
    if (!this.docKey) {
      this.setDocKey(docKeyFrom(null, window.location.search));
    }
    this._onThemeChange = () => this.syncTheme();
    try {
      this._themeObserver = new MutationObserver(this._onThemeChange);
      this._themeObserver.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ["data-theme"]
      });
      this._themeQuery = window.matchMedia("(prefers-color-scheme: dark)");
      this._themeQuery.addEventListener("change", this._onThemeChange);
    } catch {
      // Without the observer the drawing keeps the theme it had when the page was built.
    }
    loadDiagrams().then((entries) => {
      this.diagrams = entries;
      this._painted = null;
      this.paint();
    });
    loadMarked(this)
      .then((marked) => {
        this.marked = marked;
        this._painted = null;
        // marked is not read by the template, so its arrival does not render by itself.
        this.paint();
      })
      .catch(() => {
        this.renderError = true;
      });
  }

  disconnectedCallback() {
    window.removeEventListener("popstate", this._onPopState);
    window.removeEventListener("resize", this._onResize);
    if (this._scrollTarget) {
      this._scrollTarget.removeEventListener("scroll", this._onResize, true);
      this._scrollTarget = undefined;
    }
    if (this._baseTitle !== undefined) {
      document.title = this._baseTitle;
    }
    if (this._themeObserver) {
      this._themeObserver.disconnect();
    }
    if (this._themeQuery) {
      this._themeQuery.removeEventListener("change", this._onThemeChange);
    }
  }

  /** Marks the body with the theme whose drawings show. The CSS hides the other set. */
  syncTheme() {
    const target = this.template.querySelector(".doc-body");
    if (target) {
      target.setAttribute("data-diagram-theme", activeTheme());
    }
  }

  setDocKey(key, navigated = false) {
    if (key === this.docKey) {
      return;
    }
    if (!key && this._baseTitle !== undefined) {
      document.title = this._baseTitle;
    }
    this.closeDialog(false);
    if (navigated) {
      this._focusPending = true;
    }
    this.docKey = key;
    this.doc = undefined;
    this.docLoaded = false;
    this.docError = false;
    this.title = "";
    this.headings = [];
    this._painted = null;
  }

  currentHash() {
    const hash = window.location.hash || "";
    if (!hash.startsWith("#")) {
      return null;
    }
    try {
      return decodeURIComponent(hash.slice(1)) || null;
    } catch {
      return null;
    }
  }

  get showList() {
    return !this.docKey;
  }

  get showDoc() {
    return Boolean(this.docKey);
  }

  get listItems() {
    return this.docs.map((d) => ({
      key: d.key,
      title: d.title,
      badge: badgeFor(d.key),
      href: docHref(d.key),
      // Shown when the list read carries them. An ADR carries status and decisionDate.
      status: d.status || "",
      date: d.date || d.decisionDate || "",
      hasMeta: Boolean(d.status || d.date || d.decisionDate)
    }));
  }

  /** The list's groups. A group with no document is left out. */
  get groups() {
    const items = this.listItems;
    return DOC_GROUPS.map((group) => {
      const members = items.filter((i) => groupFor(i.key) === group.key);
      return {
        key: group.key,
        label: group.label,
        isOpenGroup: group.open,
        isExpanded: Boolean(this.openedGroups[group.key]),
        isDecisions: group.key === "decisions",
        items: members,
        summaryLabel: `${group.label}, ${members.length} ${members.length === 1 ? "record" : "records"}`
      };
    }).filter((group) => group.items.length > 0);
  }

  get hasDocs() {
    return this.docs.length > 0;
  }

  get listEmpty() {
    return this.docsLoaded && this.docs.length === 0;
  }

  /** The folder of decision records on GitHub, built from the repository constant. */
  get decisionsUrl() {
    return `${REPO_URL}/tree/main/docs/adr`;
  }

  get listHref() {
    return docsPath();
  }

  get isLoading() {
    return this.showDoc && !this.docError && !this.renderError && !this.title;
  }

  get showDocMissing() {
    return this.showDoc && this.docError;
  }

  get showRenderError() {
    return this.showDoc && this.renderError && !this.docError;
  }

  /** The next document in the list's order, or null at the end. */
  get nextDoc() {
    const order = this.groups.flatMap((group) => group.items);
    const at = order.findIndex((item) => item.key === this.docKey);
    return at >= 0 && at < order.length - 1 ? order[at + 1] : null;
  }

  get hasNextDoc() {
    return Boolean(this.nextDoc);
  }

  get nextHref() {
    return this.nextDoc ? this.nextDoc.href : "";
  }

  get nextTitle() {
    return this.nextDoc ? this.nextDoc.title : "";
  }

  get dialogOpen() {
    return Boolean(this.dialogHash);
  }

  get dialogSrc() {
    return this.dialogHash
      ? `${MERMAID_DIAGRAMS}/${this.dialogHash}-${activeTheme()}.svg`
      : "";
  }

  get dialogAlt() {
    const entry = this.diagrams && this.diagrams[this.dialogHash];
    return (entry && entry.alt) || "A diagram.";
  }

  get dialogImgStyle() {
    if (this.dialogFit) {
      return "width: 100%";
    }
    if (!this.dialogWidth) {
      // Until the drawing's width is read it is held back, so it never shows at the wrong size.
      return "width: 100%; visibility: hidden";
    }
    return `width: ${Math.round(this.dialogWidth * this.dialogZoom)}px; max-width: none`;
  }

  get dialogZoomLabel() {
    return this.dialogFit
      ? "Fit to width"
      : `${Math.round(this.dialogZoom * 100)} percent`;
  }

  get pageTitle() {
    return this.title || (this.doc && this.doc.title) || "";
  }

  get githubUrl() {
    const url = this.doc && this.doc.htmlUrl;
    return typeof url === "string" && url.startsWith("https://") ? url : null;
  }

  get fetchedLabel() {
    const value = this.doc && this.doc.fetchedAt;
    if (!value) {
      return "";
    }
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? "" : date.toISOString().slice(0, 10);
  }

  get hasToc() {
    return this.tocItems.length > 0;
  }

  get tocItems() {
    return this.headings
      .filter((h) => h.depth === 2 || h.depth === 3)
      .map((h) => ({
        id: h.id,
        text: h.text,
        href: docHref(this.docKey, h.id),
        className: h.depth === 3 ? "toc-item toc-sub" : "toc-item"
      }));
  }

  get isTruncated() {
    return Boolean(this.doc && this.doc.truncated);
  }

  renderedCallback() {
    this.paint();
    this.settleFocus();
    if (this._dialogFocusPending) {
      const dialog = this.template.querySelector("dialog.dd-dialog");
      const close = this.template.querySelector(".dd-close");
      if (dialog && close) {
        this._dialogFocusPending = false;
        // A modal dialog sits in the top layer, above the site's sticky header.
        if (!dialog.open) {
          if (typeof dialog.showModal === "function") {
            dialog.showModal();
          } else {
            dialog.setAttribute("open", "");
          }
        }
        close.focus();
      }
    }
  }

  /**
   * After the visitor moved between the list and a document, once the new view has its
   * heading, moves focus there and says where they are. A hash that names a heading in the
   * document keeps the deep link behaviour, which focuses that heading instead, but the
   * move is still announced.
   */
  settleFocus() {
    if (!this._focusPending) {
      return;
    }
    const heading = this.template.querySelector("h1.docs-title");
    if (!heading) {
      return;
    }
    if (this.showDoc) {
      const ready =
        this.docError ||
        this.renderError ||
        (this.doc && this._painted === this.doc);
      if (!ready) {
        return;
      }
    }
    this._focusPending = false;
    const hash = this.showDoc ? this.currentHash() : null;
    const deepLink = Boolean(hash && this.resolveId(hash));
    if (!deepLink) {
      heading.focus();
    }
    // The title can still be changing to the one in the markdown, so it is read from the state.
    const name =
      this.showDoc && this.doc ? this.pageTitle : heading.textContent.trim();
    this.announcement = this.showDoc ? `${name} opened` : "Document list";
  }

  /** Fills the manual DOM body once per document, then scrolls to a pending hash. */
  paint() {
    if (!this.showDoc || !this.doc || !this.marked || !this.diagrams) {
      return;
    }
    const target = this.template.querySelector(".doc-body");
    if (!target) {
      return;
    }
    if (this._painted !== this.doc) {
      this._painted = this.doc;
      const known = new Map(this.docs.map((d) => [d.path, d.key]));
      try {
        const result = renderMarkdown(this.marked, this.doc.content, {
          doc: document,
          baseUrl: this.githubUrl,
          figures: this.figures,
          diagrams: { base: MERMAID_DIAGRAMS, entries: this.diagrams },
          docHrefForPath: (path, hash) => {
            return known.has(path) ? docHref(known.get(path), hash) : null;
          }
        });
        while (target.firstChild) {
          target.removeChild(target.firstChild);
        }
        target.appendChild(result.fragment);
        this.syncTheme();
        this.aliases = result.aliases;
        this.headings = result.headings;
        this.title = result.title || this.doc.title || this.docKey;
        this.renderError = false;
        document.title = `${this.title} | ${TITLE_SUFFIX}`;
        this.watchScroll(target);
      } catch {
        this.renderError = true;
        return;
      }
      if (this._trackedKey !== this.docKey && EVENTS.DOCS_OPENED) {
        this._trackedKey = this.docKey;
        trackEvent(EVENTS.DOCS_OPENED, { doc_key: this.docKey });
      }
    }
    this.refreshScrollCues();
    this.scrollToPending();
  }

  /** Listens for a table scrolling inside the body, which does not bubble, so its cue can update. */
  watchScroll(target) {
    if (this._scrollTarget !== target) {
      if (this._scrollTarget) {
        this._scrollTarget.removeEventListener("scroll", this._onResize, true);
      }
      target.addEventListener("scroll", this._onResize, true);
      this._scrollTarget = target;
    }
  }

  /**
   * Marks each table that is wider than its box, and each that has reached its right edge, so
   * the page shows "Scroll for more" and the fade only while there is more to see.
   */
  refreshScrollCues() {
    const body = this.template.querySelector(".doc-body");
    if (!body) {
      return;
    }
    for (const wrap of body.querySelectorAll(".table-wrap")) {
      const box = wrap.querySelector(".table-scroll, .doc-pre");
      const more = box ? box.scrollWidth - box.clientWidth : 0;
      const scrollable = more > 1;
      wrap.classList.toggle("is-scrollable", scrollable);
      wrap.classList.toggle("at-end", scrollable && box.scrollLeft >= more - 1);
    }
  }

  scrollToPending() {
    const hash = this._pendingHash;
    if (!hash) {
      return;
    }
    if (this.scrollToHeading(hash)) {
      this._pendingHash = null;
      // The page above the body can still grow after the first scroll, for example while
      // the layout's fonts and images arrive, so the heading is placed once more.
      setTimeout(() => this.settle(hash), SETTLE_MS);
    }
  }

  /** Scrolls to the heading again if the page moved it away from the top since. */
  settle(hash) {
    const id = this.resolveId(hash);
    const heading = id ? this.findHeading(id) : null;
    if (!heading) {
      return;
    }
    const top = heading.getBoundingClientRect().top;
    if (top < 0 || top > window.innerHeight / 3) {
      heading.scrollIntoView({ block: "start" });
    }
  }

  /** Scrolls to a heading by id or GitHub alias and moves focus to it. */
  scrollToHeading(hash) {
    const id = this.resolveId(hash);
    const heading = id ? this.findHeading(id) : null;
    if (!heading) {
      return false;
    }
    heading.scrollIntoView({ block: "start" });
    heading.focus({ preventScroll: true });
    return true;
  }

  resolveId(hash) {
    if (this.findHeading(hash)) {
      return hash;
    }
    return this.aliases.get(hash) || null;
  }

  findHeading(id) {
    const body = this.template.querySelector(".doc-body");
    if (!body) {
      return null;
    }
    for (const node of body.querySelectorAll(".doc-heading")) {
      if (node.id === id) {
        return node;
      }
    }
    return null;
  }

  /** A click on an in-document link: scroll and focus, and keep the address in step. */
  handleBodyClick(event) {
    const opener =
      event.target.closest && event.target.closest("button.doc-drawing-open");
    if (opener) {
      this.openDialog(opener);
      return;
    }
    const anchor = event.target.closest ? event.target.closest("a") : null;
    if (!anchor || !anchor.dataset || !anchor.dataset.hash) {
      return;
    }
    event.preventDefault();
    this.goToHeading(anchor.dataset.hash);
  }

  /**
   * A contents link. Below 64em the contents close first and the scroll waits for that
   * render, because closing them moves every heading up.
   */
  handleTocClick(event) {
    event.preventDefault();
    const id = event.currentTarget.dataset.id;
    if (isStacked() && this.tocOpen) {
      this.tocOpen = false;
      this._pendingHash = id;
      this.updateAddress(id);
      return;
    }
    this.goToHeading(id);
  }

  goToHeading(id) {
    if (this.scrollToHeading(id)) {
      this.updateAddress(id);
    }
  }

  updateAddress(id) {
    try {
      window.history.replaceState(
        window.history.state,
        "",
        docHref(this.docKey, id)
      );
    } catch {
      // The address stays as it was. The page still scrolls.
    }
  }

  /** Opens the full size view of the drawing a button names, at the drawing's own width. */
  openDialog(button) {
    const hash = button.dataset.hash;
    if (!hash) {
      return;
    }
    this._opener = button;
    this.dialogLabel = button.dataset.label || "Diagram";
    this.dialogZoom = 1;
    this.dialogFit = false;
    this.dialogWidth = 0;
    this.dialogHash = hash;
    this._dialogFocusPending = true;
    drawingWidth(this.dialogSrc).then((width) => {
      if (this.dialogHash !== hash) {
        return;
      }
      if (width) {
        this.dialogWidth = width;
      } else {
        this.dialogFit = true;
      }
    });
  }

  closeDialog(restoreFocus = true) {
    if (!this.dialogHash) {
      return;
    }
    this.dialogHash = "";
    this._dialogFocusPending = false;
    const opener = this._opener;
    this._opener = undefined;
    if (restoreFocus && opener && typeof opener.focus === "function") {
      opener.focus();
    }
  }

  /** The browser closed the dialog itself, for example with Escape. */
  handleDialogNativeClose() {
    this.closeDialog();
  }

  handleDialogClose() {
    this.closeDialog();
  }

  handleBackdropClick(event) {
    if (event.target === event.currentTarget) {
      this.closeDialog();
    }
  }

  handleDialogKeydown(event) {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      this.closeDialog();
      return;
    }
    if (event.key !== "Tab") {
      return;
    }
    const items = [
      ...this.template.querySelectorAll(
        ".dd-panel button, .dd-panel [tabindex='0']"
      )
    ];
    if (!items.length) {
      return;
    }
    const active = this.template.activeElement;
    const first = items[0];
    const last = items[items.length - 1];
    if (event.shiftKey && (active === first || !active)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  }

  handleZoomIn() {
    this.dialogFit = false;
    this.dialogZoom = Math.min(ZOOM_MAX, this.dialogZoom * ZOOM_STEP);
  }

  handleZoomOut() {
    this.dialogFit = false;
    this.dialogZoom = Math.max(ZOOM_MIN, this.dialogZoom / ZOOM_STEP);
  }

  handleActualSize() {
    this.dialogFit = false;
    this.dialogZoom = 1;
  }

  handleFitWidth() {
    this.dialogFit = true;
  }

  handleGroupToggle(event) {
    const key = event.currentTarget.dataset.group;
    const open = event.currentTarget.open;
    if (key && Boolean(this.openedGroups[key]) !== open) {
      this.openedGroups = { ...this.openedGroups, [key]: open };
    }
  }

  handleTocToggle(event) {
    this.tocOpen = event.currentTarget.open;
  }
}
