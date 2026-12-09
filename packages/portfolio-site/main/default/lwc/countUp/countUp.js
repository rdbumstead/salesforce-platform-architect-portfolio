/**
 * @description       : One count up for every figure on the site that counts, the same pattern
 *                      as the Delivery numbers panel. The real figure is in the markup from the
 *                      start, so a screen reader reads it once and a page with no JavaScript
 *                      shows it. When the figure scrolls into view after the visitor has
 *                      scrolled, the host draws a copy hidden from assistive technology that
 *                      counts from 0 over about 900 ms on top of the real figure, which fades
 *                      out for those frames. Nothing counts when the figure is already on
 *                      screen at the top of the page, when the system asks for reduced motion
 *                      (c/motionPreference), or when the browser has no IntersectionObserver
 *                      or requestAnimationFrame.
 *                      splitFigure reads a figure as text around its first whole number, so
 *                      "646 Apex tests", "1,234" and "$0" keep their own words while only the
 *                      number counts. Each host draws the real figure and the copy in one grid
 *                      cell, so nothing shifts while it counts.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @trailhead         : https://www.salesforce.com/trailblazer/rbumstead
 * @Created           : 12/08/2026
 **/
import { isReduced } from "c/motionPreference";

/** How long a count runs, in milliseconds. */
export const COUNT_MS = 900;

/**
 * Splits a figure into the text before its first whole number, the number and the text after.
 * The number may carry thousands separators. A decimal number, or text with no number, gives
 * null, so it is shown as it is and never counts.
 * @param {*} text the figure as shown, such as "646 Apex tests"
 * @returns {{before: string, value: number, after: string, grouped: boolean}|null} the parts
 */
export function splitFigure(text) {
  if (typeof text !== "string") {
    return null;
  }
  const match = /^([^\d]*?)(\d{1,3}(?:,\d{3})+|\d+)(?![.\d])(.*)$/.exec(text);
  if (!match) {
    return null;
  }
  const value = Number(match[2].replace(/,/g, ""));
  if (!Number.isFinite(value)) {
    return null;
  }
  return {
    before: match[1],
    value,
    after: match[3],
    grouped: match[2].includes(",") || value >= 1000
  };
}

/**
 * The figure part way through its count: the number at that share, eased, in the same format,
 * with the words around it unchanged. Text with no number comes back as it is.
 * @param {string} text the figure as shown
 * @param {number} progress from 0 to 1
 * @returns {string} the text to draw for this frame
 */
export function figureAt(text, progress) {
  const parts = splitFigure(text);
  if (!parts) {
    return text;
  }
  const share = Math.min(1, Math.max(0, Number(progress) || 0));
  const now = Math.floor(parts.value * share);
  const shown = parts.grouped ? now.toLocaleString("en-US") : String(now);
  return `${parts.before}${shown}${parts.after}`;
}

/**
 * Whether a figure has a number above zero to count. "$0" and text with no number do not.
 * @param {string} text the figure as shown
 * @returns {boolean} true when it can count
 */
export function canCount(text) {
  const parts = splitFigure(text);
  return Boolean(parts && parts.value > 0);
}

/**
 * Watches an element and runs one count when it scrolls into view after a scroll. onFrame gets
 * the eased progress from 0 to 1 on each frame and true while counting, then 1 and false when
 * done. Returns a function that stops watching and cancels a count under way.
 * @param {Element} target the element to watch
 * @param {function(number, boolean): void} onFrame called with progress and counting
 * @returns {function(): void} stops everything
 */
export function watchCountUp(target, onFrame) {
  if (
    !target ||
    typeof onFrame !== "function" ||
    isReduced() ||
    typeof window.IntersectionObserver !== "function" ||
    typeof window.requestAnimationFrame !== "function"
  ) {
    return () => {};
  }
  let frame = null;
  let observer = new window.IntersectionObserver((entries) => {
    if (!entries.some((entry) => entry.isIntersecting)) {
      return;
    }
    stopWatching();
    // On screen at the top of the page, before any scroll: leave the figure as it is.
    if (!window.scrollY || isReduced()) {
      return;
    }
    let started = null;
    const step = (now) => {
      if (started === null) {
        started = now;
      }
      const share = Math.min(1, (now - started) / COUNT_MS);
      if (share < 1) {
        onFrame(1 - Math.pow(1 - share, 3), true);
        frame = window.requestAnimationFrame(step);
      } else {
        frame = null;
        onFrame(1, false);
      }
    };
    onFrame(0, true);
    frame = window.requestAnimationFrame(step);
  });
  function stopWatching() {
    if (observer) {
      observer.disconnect();
      observer = null;
    }
  }
  observer.observe(target);
  return () => {
    stopWatching();
    if (frame !== null && typeof window.cancelAnimationFrame === "function") {
      window.cancelAnimationFrame(frame);
    }
    if (frame !== null) {
      frame = null;
      onFrame(1, false);
    }
  };
}
