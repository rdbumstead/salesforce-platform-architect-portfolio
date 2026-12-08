/**
 * @description       : The contents list's jump handshake. A page's contents list cannot reach into
 *                      the shadow root of the story component that holds a section, so it asks
 *                      instead: jumpTo(section) dispatches a portfolio-section-jump document event
 *                      with { section }. Each story component that holds sections calls
 *                      onSectionJump(callback) when it connects, keeps the returned function, calls
 *                      it when it disconnects, and in the callback calls
 *                      revealSection(this.template, section). That finds the element marked
 *                      data-section with that name, opens any closed details around it, scrolls it
 *                      into view with the visitor's motion preference and moves focus to it. A
 *                      component that does not hold the section answers false and does nothing.
 *                      Every function answers without throwing when the document or the element is
 *                      missing.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @trailhead         : https://www.salesforce.com/trailblazer/rbumstead
 * @Created           : 12/07/2026
 **/
import { scrollBehavior } from "c/motionPreference";

/** The document event the contents list sends and each story component hears. */
export const SECTION_JUMP_EVENT = "portfolio-section-jump";

/** The attribute that names a section inside a story component's template. */
export const SECTION_ATTRIBUTE = "data-section";

/**
 * Asks whichever component holds a section to show it.
 * @param {string} section the section name, such as "decisions"
 * @returns {boolean} true when the event was dispatched
 */
export function jumpTo(section) {
  if (typeof section !== "string" || section.length === 0) {
    return false;
  }
  try {
    document.dispatchEvent(
      new CustomEvent(SECTION_JUMP_EVENT, { detail: { section } })
    );
    return true;
  } catch {
    return false;
  }
}

/**
 * Calls back with the section name whenever the contents list asks for one.
 * @param {function(string): void} callback runs on each request
 * @returns {function(): void} removes the listener
 */
export function onSectionJump(callback) {
  if (typeof callback !== "function") {
    return () => {};
  }
  const listener = (event) => {
    const section = event && event.detail && event.detail.section;
    if (typeof section === "string" && section.length > 0) {
      callback(section);
    }
  };
  try {
    document.addEventListener(SECTION_JUMP_EVENT, listener);
  } catch {
    return () => {};
  }
  return () => {
    try {
      document.removeEventListener(SECTION_JUMP_EVENT, listener);
    } catch {
      // Nothing to remove.
    }
  };
}

/**
 * Opens every closed details element between a section and the template root, so a folded
 * section shows before it scrolls.
 * @param {Element} element the section element
 */
function openAncestors(element) {
  let current = element.parentElement;
  while (current) {
    if (current.tagName === "DETAILS" && !current.open) {
      current.open = true;
    }
    current = current.parentElement;
  }
}

/**
 * Shows the element marked data-section with this name inside a component's template.
 * @param {object} template the component's this.template
 * @param {string} section the section name
 * @returns {boolean} true when the section was found and shown
 */
export function revealSection(template, section) {
  if (typeof section !== "string" || section.length === 0) {
    return false;
  }
  try {
    const target =
      template && typeof template.querySelector === "function"
        ? template.querySelector(`[${SECTION_ATTRIBUTE}="${section}"]`)
        : null;
    if (!target) {
      return false;
    }
    openAncestors(target);
    if (typeof target.scrollIntoView === "function") {
      target.scrollIntoView({ behavior: scrollBehavior(), block: "start" });
    }
    if (!target.hasAttribute("tabindex")) {
      target.setAttribute("tabindex", "-1");
    }
    if (typeof target.focus === "function") {
      target.focus({ preventScroll: true });
    }
    return true;
  } catch {
    return false;
  }
}
