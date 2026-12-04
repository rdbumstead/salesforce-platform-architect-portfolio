/**
 * @description       : The picture on a featured case study card. The card draws it as a small
 *                      thumbnail beside the title, and again large in its dialog, where full is
 *                      set and the image loads at once. Three keys show a
 *                      picture of the real work as a WebP from the Case_Study_Images static
 *                      resource, one for light and one for dark: the literacy nonprofit's
 *                      decision matrix, the Employer Hub's inquiry flow, and one governed
 *                      deploy record. The site-org key draws the path from org records to a
 *                      static page as an inline SVG on the site's tokens. The key comes from
 *                      Project__c.Card_Figure__c through the card. Any other key, or none,
 *                      renders nothing and takes no space.
 *                      The figure map below also decides which work is private, so a card never
 *                      has to. isPrivateFigure tells the card, which adds "private" to its
 *                      client line. The pictures hold no client name, no logo and no record data.
 *                      The host fills the width its parent gives it at 16 to 7, and the image
 *                      carries its own width and height, so the picture holds its space before
 *                      it loads.
 *                      The dark picture shows when the site's dark theme is on. That is
 *                      data-theme="dark" on the html element, or no data-theme and a dark
 *                      system setting, the same rule the site's styles use.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @Created           : 11/20/2026
 **/
import { LightningElement, api } from "lwc";
import CASE_STUDY_IMAGES from "@salesforce/resourceUrl/Case_Study_Images";

const DARK_QUERY = "(prefers-color-scheme: dark)";

export const FIGURES = {
  "literacy-platform": {
    label:
      "Decision matrix for a literacy nonprofit: the top of the live scoring table, with three platform options scored against ten weighted criteria and the Nonprofit Success Pack and Program Management option chosen. Client work, private.",
    isPrivate: true,
    file: "literacy-platform"
  },
  "employer-hub": {
    label:
      "Employer inquiry flow, part one: the numbered steps from the employer's form through matching, case creation and routing. Client work, private.",
    isPrivate: true,
    file: "employer-hub"
  },
  "site-org": {
    label:
      "How this site works. 1, a GitHub Actions build reads the Salesforce org's export API. 2, it deploys static pages to Cloudflare. 3, a visitor loads a page from Cloudflare. 4, a form or lab request goes to a Cloudflare function. 5, the function calls the org's actions API with an edge token and sends the answer back.",
    isPrivate: false,
    file: null
  },
  glassops: {
    label:
      "One governed deploy record from the GlassOps governance page, dated Nov 21, 2026. It shows Success, the commit, the signed permit, the approver, the validation's tests and coverage, and the gate checks the deploy passed.",
    isPrivate: false,
    file: "governed-deploy"
  }
};

/**
 * Whether a figure key belongs to private client work.
 * @param {*} key a Card_Figure__c value
 * @returns {boolean} true only for a known private key
 */
export function isPrivateFigure(key) {
  const k = typeof key === "string" ? key.trim() : "";
  return (
    Object.prototype.hasOwnProperty.call(FIGURES, k) && FIGURES[k].isPrivate
  );
}

/**
 * Whether the site's dark theme is on right now.
 * @returns {boolean} true for data-theme dark, or a dark system setting with no chosen theme
 */
export function isDarkTheme() {
  const chosen = document.documentElement.getAttribute("data-theme");
  if (chosen === "dark") return true;
  if (chosen === "light") return false;
  try {
    return window.matchMedia(DARK_QUERY).matches;
  } catch {
    return false;
  }
}

export default class CaseStudyFigure extends LightningElement {
  @api figureKey;
  /** True for the large picture in the card's dialog, which loads at once. */
  @api full = false;
  /**
   * True inside a control that already names the picture, such as the card's thumbnail button.
   * The picture is then hidden from assistive tech, so its text is not read as the button's
   * visible label.
   */
  @api decorative = false;

  dark = false;

  connectedCallback() {
    this.dark = isDarkTheme();
    this._onThemeChange = () => {
      this.dark = isDarkTheme();
    };
    try {
      this._themeObserver = new MutationObserver(this._onThemeChange);
      this._themeObserver.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ["data-theme"]
      });
      this._themeQuery = window.matchMedia(DARK_QUERY);
      this._themeQuery.addEventListener("change", this._onThemeChange);
    } catch {
      // Without the observer the picture keeps the theme it had when the page loaded.
    }
  }

  disconnectedCallback() {
    if (this._themeObserver) this._themeObserver.disconnect();
    if (this._themeQuery) {
      this._themeQuery.removeEventListener("change", this._onThemeChange);
    }
    this._themeObserver = undefined;
    this._themeQuery = undefined;
  }

  get figure() {
    const key = typeof this.figureKey === "string" ? this.figureKey.trim() : "";
    return Object.prototype.hasOwnProperty.call(FIGURES, key)
      ? { key, ...FIGURES[key] }
      : null;
  }

  get isSiteOrg() {
    return this.figure?.key === "site-org";
  }

  get hasImage() {
    return Boolean(this.figure?.file);
  }

  get src() {
    return this.hasImage
      ? `${CASE_STUDY_IMAGES}/${this.figure.file}-${this.dark ? "dark" : "light"}.webp`
      : "";
  }

  get loading() {
    return this.full ? "eager" : "lazy";
  }

  get label() {
    return this.figure ? this.figure.label : "";
  }

  get drawingRole() {
    return this.decorative ? null : "img";
  }

  get drawingLabel() {
    return this.decorative ? null : this.label;
  }

  get drawingHidden() {
    return this.decorative ? "true" : null;
  }

  get imageAlt() {
    return this.decorative ? "" : this.label;
  }

  renderedCallback() {
    this.classList.toggle("is-empty", !this.figure);
  }
}
