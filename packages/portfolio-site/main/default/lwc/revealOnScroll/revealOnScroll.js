/**
 * @description       : The shared scroll effects. revealOnScroll(elements) fades each element
 *                      that starts below the screen up 14 px into place as it scrolls into view.
 *                      fillOnView(bars) lets each bar whose length is an inline --s scale grow
 *                      from empty as it scrolls into view. componentBlocks(roots) lists the
 *                      components a page placed, for the theme layout to reveal.
 *                      onFirstHeight(elements, filled) says when one that was empty gets its
 *                      content, so the layout can judge the page again. Every element
 *                      keeps its finished look in the markup and the CSS, and only this script
 *                      sets the start state, so content shows in full where JavaScript or
 *                      IntersectionObserver never runs. Nothing starts when c/motionPreference
 *                      says motion is reduced, and a change to reduced, or printing, shows
 *                      everything at once. Each function returns a stop function that shows what
 *                      is still waiting and lets go of its listeners.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @trailhead         : https://www.salesforce.com/trailblazer/rbumstead
 * @Created           : 12/08/2026
 **/
import { isReduced, onMotionChange } from "c/motionPreference";

/** How far below its place an element starts. */
export const REVEAL_SHIFT = "translateY(14px)";

/** How long the fade and the rise take, in ms. */
export const REVEAL_MS = 550;

/** The easing of the rise, the same curve the page view rise uses. */
export const REVEAL_EASING = "cubic-bezier(0.2, 0.7, 0.2, 1)";

/**
 * How much of an element must be on screen before it shows: this share of the element, or
 * this share of the screen's height for an element taller than the screen can ever fit.
 */
export const REVEAL_THRESHOLD = 0.15;

// Fine steps, so a tall element is seen again as more of it scrolls into view.
const STEPS = [0, 0.01, 0.02, 0.05, 0.1, 0.15, 0.25, 0.5, 0.75, 1];

const NOOP = () => {};

// The elements a running reveal has hidden. Each is hidden once, so looking at a page again never
// fades out a part the visitor has already seen fade in.
const hiddenOnce = new WeakSet();

/**
 * Whether the effects can run: a browser with IntersectionObserver and motion not reduced.
 * @returns {boolean} true when the start state may be set
 */
export function canAnimate() {
  return (
    typeof window !== "undefined" &&
    typeof window.IntersectionObserver === "function" &&
    !isReduced()
  );
}

function screenHeight() {
  return (
    window.innerHeight ||
    (document.documentElement && document.documentElement.clientHeight) ||
    0
  );
}

/**
 * Whether an observer entry has enough of its element on screen to show it.
 * @param {IntersectionObserverEntry} entry the entry
 * @returns {boolean} true once REVEAL_THRESHOLD of the element, or of the screen, is in view
 */
export function enoughInView(entry) {
  if (!entry || !entry.isIntersecting) {
    return false;
  }
  if (entry.intersectionRatio >= REVEAL_THRESHOLD) {
    return true;
  }
  const height =
    entry.rootBounds && entry.rootBounds.height
      ? entry.rootBounds.height
      : screenHeight();
  const seen = entry.intersectionRect ? entry.intersectionRect.height : 0;
  return height > 0 && seen >= height * REVEAL_THRESHOLD;
}

/**
 * Whether an element starts wholly below the screen. Only those are hidden, so nothing the
 * visitor can already see ever fades out.
 * @param {Element} element the element
 * @returns {boolean} true when its top is at or below the bottom of the screen
 */
export function startsBelowScreen(element) {
  const box = element.getBoundingClientRect();
  const height = screenHeight();
  return box.height > 0 && height > 0 && box.top >= height;
}

/**
 * Watches a set of elements and runs a callback for each one once enough of it is in view.
 * A change to reduced motion and printing finish every element still waiting at once.
 * @param {Map<Element, *>} waiting the elements still waiting, with what each needs to finish
 * @param {function(Element, *, boolean): void} finish finishes one, animated or not
 * @returns {function(): void} finishes the rest and lets go
 */
function watch(waiting, finish) {
  let observer = null;
  const done = (element, animate) => {
    if (!waiting.has(element)) {
      return;
    }
    const saved = waiting.get(element);
    waiting.delete(element);
    if (observer) {
      observer.unobserve(element);
    }
    finish(element, saved, animate);
  };
  const finishAll = () => {
    Array.from(waiting.keys()).forEach((element) => done(element, false));
  };
  observer = new window.IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (enoughInView(entry)) {
          done(entry.target, true);
        }
      });
    },
    { threshold: STEPS }
  );
  waiting.forEach((saved, element) => observer.observe(element));
  const stopMotion = onMotionChange((reduced) => {
    if (reduced) {
      finishAll();
    }
  });
  window.addEventListener("beforeprint", finishAll);
  return () => {
    finishAll();
    observer.disconnect();
    stopMotion();
    window.removeEventListener("beforeprint", finishAll);
  };
}

function usable(elements) {
  return Array.from(elements || []).filter(
    (element) =>
      element &&
      element.style &&
      typeof element.getBoundingClientRect === "function"
  );
}

/**
 * Calls back each time an element that has no height yet gets one, such as a component whose
 * data arrives late. It runs after layout and before the browser draws, so an element hidden in
 * the callback is never seen first. Does nothing without ResizeObserver or when motion is reduced.
 * @param {Iterable<Element>} elements the elements, of which only the empty ones are watched
 * @param {function(): void} filled called once for each time one or more of them fill
 * @returns {function(): void} stops watching
 */
export function onFirstHeight(elements, filled) {
  const empty = usable(elements).filter(
    (element) => element.getBoundingClientRect().height === 0
  );
  if (
    empty.length === 0 ||
    !canAnimate() ||
    typeof window.ResizeObserver !== "function"
  ) {
    return NOOP;
  }
  const observer = new window.ResizeObserver((entries) => {
    const ready = entries.filter(
      (entry) => entry.target.getBoundingClientRect().height > 0
    );
    ready.forEach((entry) => observer.unobserve(entry.target));
    if (ready.length > 0) {
      filled();
    }
  });
  empty.forEach((element) => observer.observe(element));
  return () => observer.disconnect();
}

/**
 * Fades each element that starts below the screen up into place as it scrolls into view. An
 * element this has already hidden is skipped, so the same list can be handed over again.
 * @param {Iterable<Element>} elements the elements, such as the blocks of a page
 * @returns {function(): void} shows every element still hidden and stops watching
 */
export function revealOnScroll(elements) {
  const list = usable(elements);
  if (list.length === 0 || !canAnimate()) {
    return NOOP;
  }
  const waiting = new Map();
  list.forEach((element) => {
    if (hiddenOnce.has(element) || !startsBelowScreen(element)) {
      return;
    }
    hiddenOnce.add(element);
    const { opacity, transform, transition } = element.style;
    waiting.set(element, { opacity, transform, transition });
    element.style.opacity = "0";
    // A transform does nothing on an inline box, so an inline element only fades.
    if (window.getComputedStyle(element).display !== "inline") {
      element.style.transform = REVEAL_SHIFT;
    }
  });
  if (waiting.size === 0) {
    return NOOP;
  }
  const hidden = Array.from(waiting.keys());
  const stop = watch(waiting, (element, saved, animate) => {
    if (animate) {
      element.style.transition = `opacity ${REVEAL_MS}ms ease, transform ${REVEAL_MS}ms ${REVEAL_EASING}`;
      setTimeout(() => {
        element.style.transition = saved.transition;
      }, REVEAL_MS + 50);
    } else {
      element.style.transition = saved.transition;
    }
    element.style.opacity = saved.opacity;
    element.style.transform = saved.transform;
  });
  return () => {
    stop();
    hidden.forEach((element) => hiddenOnce.delete(element));
  };
}

/**
 * Lets each bar grow from empty as it scrolls into view. A bar draws its length as
 * transform: scaleX(var(--s)) with --s set inline to its share, and carries its own transition
 * on transform, under prefers-reduced-motion: no-preference. The bar sits at 0 only once this
 * has run, and goes back to its share two frames after it comes into view, so the change is
 * drawn as a transition.
 * A bar at 0 has no width, and at some screen widths the browser reads a box with no width as
 * out of view for good, so the bar would never grow. Each bar is watched through its parent
 * instead, its track or lane, which keeps its size, and every bar in a parent grows once that
 * parent is in view. A parent a narrow layout hides comes into view when a wider one shows it.
 * @param {Iterable<Element>} bars the bars
 * @param {string} [property] the custom property that holds the share
 * @returns {function(): void} fills every bar still empty and stops watching
 */
export function fillOnView(bars, property = "--s") {
  const list = usable(bars).filter(
    (bar) => bar.style.getPropertyValue(property) !== ""
  );
  if (list.length === 0 || !canAnimate()) {
    return NOOP;
  }
  const waiting = new Map();
  list.forEach((bar) => {
    const holder = bar.parentElement || bar;
    if (!waiting.has(holder)) {
      waiting.set(holder, []);
    }
    waiting
      .get(holder)
      .push({ bar, share: bar.style.getPropertyValue(property) });
    bar.style.setProperty(property, "0");
  });
  const frame =
    typeof window.requestAnimationFrame === "function"
      ? (callback) => window.requestAnimationFrame(callback)
      : (callback) => setTimeout(callback, 16);
  // A component that writes a new share while a bar waits, for example after a weight moves,
  // owns that value. The fill only replaces the empty start state, never a newer share.
  const fill = (bar, share) => {
    if (bar.style.getPropertyValue(property) === "0") {
      bar.style.setProperty(property, share);
    }
  };
  return watch(waiting, (holder, held, animate) => {
    const fillHeld = () => held.forEach(({ bar, share }) => fill(bar, share));
    if (animate) {
      frame(() => frame(fillHeld));
    } else {
      fillHeld();
    }
  });
}

/**
 * The components a page placed in the layout's content, for revealOnScroll. A component is an
 * element whose tag starts with c-, and one inside another is part of that one, so only the
 * outermost count. A component the page hands over directly counts as itself.
 * @param {Element[]} roots the elements in the layout's content slot
 * @returns {Element[]} the components in page order
 */
export function componentBlocks(roots) {
  const isComponent = (element) => /^c-/i.test(element.tagName || "");
  const blocks = [];
  (roots || []).forEach((root) => {
    if (!root || typeof root.querySelectorAll !== "function") {
      return;
    }
    if (isComponent(root)) {
      blocks.push(root);
      return;
    }
    root.querySelectorAll("*").forEach((element) => {
      if (!isComponent(element)) {
        return;
      }
      for (let up = element.parentElement; up && up !== root; ) {
        if (isComponent(up)) {
          return;
        }
        up = up.parentElement;
      }
      blocks.push(element);
    });
  });
  return blocks;
}
