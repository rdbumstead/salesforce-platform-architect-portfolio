/**
 * @description       : A page's contents pills on their own, for a page whose opening block is not
 *                      the case header: the home page, where c/heroBanner holds the page's h1 and
 *                      draws this row under the hero, and the Governance page, where the view
 *                      places it under the page intro. It draws the same row as
 *                      c/caseHeader: a labelled nav with one button per section, a wrapping row
 *                      on a wide screen and one "On this page" control on a phone. Each pill asks
 *                      whichever component holds its section to show it, through c/sectionJump,
 *                      so the section scrolls under the sticky header and takes focus. On a phone
 *                      the list closes before the jump starts, so the section lands where it
 *                      should. The pills are Label=section name pairs separated by a vertical bar,
 *                      set in the page's view. A part with no label or no section name draws no
 *                      pill, and no pills draws nothing.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @trailhead         : https://www.salesforce.com/trailblazer/rbumstead
 * @Created           : 12/07/2026
 **/
import { LightningElement, api } from "lwc";
import { jumpTo } from "c/sectionJump";

/**
 * Splits the contents property into pills, the way c/caseHeader reads its own. A part needs a
 * label and a section name on either side of its first equals sign.
 * @param {string} value Label=section pairs separated by a vertical bar
 * @returns {Array<{key: string, label: string, slug: string}>} the pills in order
 */
export function toPills(value) {
  return (typeof value === "string" ? value : "")
    .split("|")
    .map((part) => {
      const at = part.indexOf("=");
      return at < 0
        ? null
        : { label: part.slice(0, at).trim(), slug: part.slice(at + 1).trim() };
    })
    .filter((pill) => pill && pill.label && pill.slug)
    .map((pill, index) => ({ key: `pill-${index}`, ...pill }));
}

export default class ContentsPills extends LightningElement {
  @api contents;

  contentsOpen = false;
  pendingSlug;

  get pills() {
    return toPills(this.contents);
  }

  get hasPills() {
    return this.pills.length > 0;
  }

  get toggleLabel() {
    return this.contentsOpen ? "Hide contents" : "On this page";
  }

  get expandedText() {
    return this.contentsOpen ? "true" : "false";
  }

  get contentsClass() {
    return this.contentsOpen ? "contents contents-open" : "contents";
  }

  handleToggle() {
    this.contentsOpen = !this.contentsOpen;
  }

  /**
   * Escape closes the open phone list and puts focus back on its control. With the list closed
   * the key is left alone, so a dialog or the tour can still use it.
   */
  handleContentsKeydown(event) {
    if (event.key !== "Escape" || !this.contentsOpen) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    this.contentsOpen = false;
    const toggle = this.template.querySelector('[data-id="contents-toggle"]');
    if (toggle) {
      toggle.focus();
    }
  }

  /**
   * On a phone the open list closes first and the jump waits for that render, because the list
   * closing after the scroll starts would move the section up by the list's height.
   */
  handlePill(event) {
    const slug = event.currentTarget.dataset.slug;
    if (this.contentsOpen) {
      this.pendingSlug = slug;
      this.contentsOpen = false;
      return;
    }
    jumpTo(slug);
  }

  renderedCallback() {
    if (this.pendingSlug) {
      const slug = this.pendingSlug;
      this.pendingSlug = undefined;
      jumpTo(slug);
    }
  }
}
