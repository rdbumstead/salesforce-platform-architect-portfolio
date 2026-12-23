/**
 * Resolves once the browser reports that it has put the first text on screen.
 *
 * A frame callback is not enough. It runs before the frame is shown, so work started from it
 * competes with the very paint it means to follow. The browser's own first contentful paint
 * entry is the proof (SPAP-246).
 *
 * A tab opened in the background does not paint until it is looked at, so I stop waiting after
 * FIRST_PAINT_WAIT_MS and the page still fills in. A browser that does not report the paint
 * gets the frame callback.
 */
export const FIRST_PAINT_WAIT_MS = 3000;

const ENTRY_TYPE = "paint";
const ENTRY_NAME = "first-contentful-paint";

function reportsPaint(scope) {
  const Observer = scope.PerformanceObserver;
  return (
    typeof Observer === "function" &&
    Array.isArray(Observer.supportedEntryTypes) &&
    Observer.supportedEntryTypes.includes(ENTRY_TYPE)
  );
}

/** Turns on the font faces the build held back, so their files start after the main text. */
export function useLateFonts(doc = document) {
  doc.querySelectorAll("style[data-late-fonts]").forEach((style) => {
    style.media = "all";
  });
}

export function afterFirstPaint(scope = globalThis) {
  return new Promise((done) => {
    if (reportsPaint(scope)) {
      let observer = null;
      let timer = null;
      const finish = () => {
        scope.clearTimeout(timer);
        if (observer) observer.disconnect();
        done();
      };
      timer = scope.setTimeout(finish, FIRST_PAINT_WAIT_MS);
      observer = new scope.PerformanceObserver((list) => {
        if (list.getEntriesByName(ENTRY_NAME).length) finish();
      });
      observer.observe({ type: ENTRY_TYPE, buffered: true });
      return;
    }
    if (typeof scope.requestAnimationFrame === "function") {
      scope.requestAnimationFrame(() => scope.setTimeout(done, 0));
      return;
    }
    scope.setTimeout(done, 0);
  });
}
