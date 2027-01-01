/**
 * @description       : Unit tests for c/revealOnScroll: only elements below the screen are
 *                      hidden, and only from script, an element shows once enough of it is in
 *                      view, bars start empty and fill two frames after their track comes
 *                      into view, a shared lane is watched once,
 *                      nothing starts under reduced motion or without IntersectionObserver, a
 *                      change to reduced motion and printing show everything, and the page's
 *                      components are found inside the layout's content.
 *                      c/motionPreference is the real module.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @Created           : 12/08/2026
 **/
import {
  revealOnScroll,
  fillOnView,
  componentBlocks,
  onFirstHeight,
  enoughInView,
  REVEAL_SHIFT,
  REVEAL_MS
} from "c/revealOnScroll";

const SCREEN = 800;

let observers;
let motionListeners;

class FakeObserver {
  constructor(callback, options) {
    this.callback = callback;
    this.options = options;
    this.observed = new Set();
    this.disconnected = false;
    observers.push(this);
  }

  observe(element) {
    this.observed.add(element);
  }

  unobserve(element) {
    this.observed.delete(element);
  }

  disconnect() {
    this.disconnected = true;
    this.observed.clear();
  }

  /** Reports one element with this much of it on screen. */
  see(element, ratio, seenHeight = 0) {
    this.callback([
      {
        target: element,
        isIntersecting: ratio > 0 || seenHeight > 0,
        intersectionRatio: ratio,
        intersectionRect: { height: seenHeight },
        rootBounds: { height: SCREEN }
      }
    ]);
  }
}

function mockMotion(reduced) {
  window.matchMedia = jest.fn().mockImplementation((query) => ({
    matches: reduced && query === "(prefers-reduced-motion: reduce)",
    media: query,
    addEventListener: (type, fn) => motionListeners.push(fn),
    removeEventListener: jest.fn()
  }));
}

/** A block whose top sits at this many px from the top of the screen. */
function block(top, height = 300, tag = "div") {
  const element = document.createElement(tag);
  element.getBoundingClientRect = () => ({
    top,
    bottom: top + height,
    height,
    left: 0,
    right: 100,
    width: 100
  });
  document.body.appendChild(element);
  return element;
}

describe("c/revealOnScroll", () => {
  const realObserver = window.IntersectionObserver;
  const realMatchMedia = window.matchMedia;
  let frames;

  beforeEach(() => {
    observers = [];
    motionListeners = [];
    frames = [];
    window.IntersectionObserver = FakeObserver;
    mockMotion(false);
    Object.defineProperty(window, "innerHeight", {
      value: SCREEN,
      configurable: true
    });
    jest.useFakeTimers();
    jest.spyOn(window, "requestAnimationFrame").mockImplementation((fn) => {
      frames.push(fn);
      return frames.length;
    });
  });

  afterEach(() => {
    window.IntersectionObserver = realObserver;
    window.matchMedia = realMatchMedia;
    document.body.replaceChildren();
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  function runFrames() {
    while (frames.length) {
      frames.shift()();
    }
  }

  describe("revealOnScroll", () => {
    it("hides only the elements that start below the screen, from script", () => {
      const top = block(0);
      const edge = block(SCREEN - 1);
      const below = block(SCREEN + 200);
      revealOnScroll([top, edge, below]);
      expect(top.style.opacity).toBe("");
      expect(edge.style.opacity).toBe("");
      expect(below.style.opacity).toBe("0");
      expect(below.style.transform).toBe(REVEAL_SHIFT);
      expect([...observers[0].observed]).toEqual([below]);
    });

    it("shows an element once 15 percent of it is in view, with a transition it then removes", () => {
      const below = block(SCREEN + 200);
      revealOnScroll([below]);
      observers[0].see(below, 0.1);
      expect(below.style.opacity).toBe("0");
      observers[0].see(below, 0.15);
      expect(below.style.opacity).toBe("");
      expect(below.style.transform).toBe("");
      expect(below.style.transition).toContain(`opacity ${REVEAL_MS}ms`);
      expect(observers[0].observed.size).toBe(0);
      jest.advanceTimersByTime(REVEAL_MS + 50);
      expect(below.style.transition).toBe("");
    });

    it("shows an element taller than the screen once it fills 15 percent of the screen", () => {
      const tall = block(SCREEN + 10, SCREEN * 10);
      revealOnScroll([tall]);
      observers[0].see(tall, 0.01, SCREEN * 0.1);
      expect(tall.style.opacity).toBe("0");
      observers[0].see(tall, 0.02, SCREEN * 0.15);
      expect(tall.style.opacity).toBe("");
    });

    it("puts back the inline styles the element had", () => {
      const below = block(SCREEN + 200);
      below.style.opacity = "0.9";
      below.style.transform = "scale(1)";
      revealOnScroll([below]);
      observers[0].see(below, 1);
      jest.advanceTimersByTime(REVEAL_MS + 50);
      expect(below.style.opacity).toBe("0.9");
      expect(below.style.transform).toBe("scale(1)");
    });

    it("only fades an inline element, since a transform does nothing there", () => {
      const inline = block(SCREEN + 200, 300, "span");
      inline.style.display = "inline";
      revealOnScroll([inline]);
      expect(inline.style.opacity).toBe("0");
      expect(inline.style.transform).toBe("");
    });

    it("leaves everything as it is when motion is reduced", () => {
      mockMotion(true);
      const below = block(SCREEN + 200);
      const stop = revealOnScroll([below]);
      expect(below.style.opacity).toBe("");
      expect(observers).toHaveLength(0);
      expect(() => stop()).not.toThrow();
    });

    it("leaves everything as it is without IntersectionObserver", () => {
      window.IntersectionObserver = undefined;
      const below = block(SCREEN + 200);
      revealOnScroll([below]);
      expect(below.style.opacity).toBe("");
      expect(below.style.transform).toBe("");
    });

    it("shows everything at once when the system asks for reduced motion", () => {
      const a = block(SCREEN + 200);
      const b = block(SCREEN + 900);
      revealOnScroll([a, b]);
      motionListeners.forEach((fn) => fn({ matches: true }));
      window.matchMedia = jest.fn().mockImplementation((query) => ({
        matches: query === "(prefers-reduced-motion: reduce)"
      }));
      motionListeners.forEach((fn) => fn());
      expect(a.style.opacity).toBe("");
      expect(b.style.opacity).toBe("");
      expect(a.style.transition).toBe("");
    });

    it("shows everything before the page prints", () => {
      const below = block(SCREEN + 200);
      revealOnScroll([below]);
      window.dispatchEvent(new CustomEvent("beforeprint"));
      expect(below.style.opacity).toBe("");
    });

    it("shows what is still hidden and stops watching when stopped", () => {
      const below = block(SCREEN + 200);
      const stop = revealOnScroll([below]);
      stop();
      expect(below.style.opacity).toBe("");
      expect(observers[0].disconnected).toBe(true);
      window.dispatchEvent(new CustomEvent("beforeprint"));
    });

    it("starts no observer when nothing is below the screen", () => {
      revealOnScroll([block(0), block(100)]);
      expect(observers).toHaveLength(0);
    });

    it("hides an element only once, so a second look never fades it out again", () => {
      const seen = block(SCREEN + 200);
      const waiting = block(SCREEN + 900);
      revealOnScroll([seen, waiting]);
      observers[0].see(seen, 1);
      revealOnScroll([seen, waiting]);
      expect(seen.style.opacity).toBe("");
      expect(waiting.style.opacity).toBe("0");
      expect(observers).toHaveLength(1);
      observers[0].see(waiting, 1);
      expect(waiting.style.opacity).toBe("");
    });

    it("ignores missing and empty input", () => {
      expect(() => revealOnScroll(null)()).not.toThrow();
      expect(() => revealOnScroll([null, {}])()).not.toThrow();
      expect(observers).toHaveLength(0);
    });
  });

  describe("onFirstHeight", () => {
    const realResize = window.ResizeObserver;
    let resizers;

    beforeEach(() => {
      resizers = [];
      window.ResizeObserver = class {
        constructor(callback) {
          this.callback = callback;
          this.observed = new Set();
          resizers.push(this);
        }

        observe(element) {
          this.observed.add(element);
        }

        unobserve(element) {
          this.observed.delete(element);
        }

        disconnect() {
          this.observed.clear();
        }
      };
    });

    afterEach(() => {
      window.ResizeObserver = realResize;
    });

    it("watches only the empty elements and calls back once one has a height", () => {
      const empty = block(700, 0);
      const filled = jest.fn();
      onFirstHeight([block(0), empty], filled);
      expect([...resizers[0].observed]).toEqual([empty]);
      resizers[0].callback([{ target: empty }]);
      expect(filled).not.toHaveBeenCalled();
      empty.getBoundingClientRect = () => ({ top: 700, height: 500 });
      resizers[0].callback([{ target: empty }]);
      expect(filled).toHaveBeenCalledTimes(1);
      expect(resizers[0].observed.size).toBe(0);
    });

    it("stops watching when asked", () => {
      const stop = onFirstHeight([block(700, 0)], jest.fn());
      stop();
      expect(resizers[0].observed.size).toBe(0);
    });

    it("watches nothing when motion is reduced, with nothing empty or without ResizeObserver", () => {
      onFirstHeight([block(0)], jest.fn())();
      mockMotion(true);
      onFirstHeight([block(700, 0)], jest.fn())();
      mockMotion(false);
      expect(resizers).toHaveLength(0);
      window.ResizeObserver = undefined;
      expect(() => onFirstHeight([block(700, 0)], jest.fn())()).not.toThrow();
    });
  });

  describe("enoughInView", () => {
    it("needs the element to intersect", () => {
      expect(enoughInView(null)).toBe(false);
      expect(
        enoughInView({ isIntersecting: false, intersectionRatio: 1 })
      ).toBe(false);
    });

    it("falls back to the window height when the root has no height", () => {
      expect(
        enoughInView({
          isIntersecting: true,
          intersectionRatio: 0.01,
          intersectionRect: { height: SCREEN * 0.2 },
          rootBounds: null
        })
      ).toBe(true);
    });
  });

  describe("fillOnView", () => {
    /** A bar inside its own track, or inside the track given. */
    function bar(share, track = block(0, 10, "span")) {
      const element = document.createElement("span");
      element.style.setProperty("--s", share);
      track.appendChild(element);
      return element;
    }

    it("empties each bar from script and fills it two frames after its track comes into view", () => {
      const a = bar("0.6");
      fillOnView([a]);
      expect(a.style.getPropertyValue("--s")).toBe("0");
      observers[0].see(a.parentElement, 1);
      expect(a.style.getPropertyValue("--s")).toBe("0");
      runFrames();
      expect(a.style.getPropertyValue("--s")).toBe("0.6");
    });

    it("watches the track and not the bar, since a bar at 0 has no width", () => {
      const a = bar("0.6");
      fillOnView([a]);
      expect([...observers[0].observed]).toEqual([a.parentElement]);
      observers[0].see(a.parentElement, 1);
      expect(observers[0].observed.size).toBe(0);
    });

    it("watches a shared lane once and grows every bar in it together", () => {
      const lane = block(0, 30);
      const a = bar("0.6", lane);
      const b = bar("0.25", lane);
      fillOnView([a, b]);
      expect([...observers[0].observed]).toEqual([lane]);
      observers[0].see(lane, 1);
      runFrames();
      expect(a.style.getPropertyValue("--s")).toBe("0.6");
      expect(b.style.getPropertyValue("--s")).toBe("0.25");
    });

    it("watches a bar with no parent element itself", () => {
      const loose = document.createElement("span");
      loose.style.setProperty("--s", "0.7");
      fillOnView([loose]);
      expect([...observers[0].observed]).toEqual([loose]);
      observers[0].see(loose, 1);
      runFrames();
      expect(loose.style.getPropertyValue("--s")).toBe("0.7");
    });

    it("skips a bar with no share of its own", () => {
      const plain = block(0, 8);
      fillOnView([plain]);
      expect(observers).toHaveLength(0);
      expect(plain.style.getPropertyValue("--s")).toBe("");
    });

    it("takes another property name", () => {
      const a = block(0, 8);
      a.style.setProperty("--fill", "0.3");
      fillOnView([a], "--fill");
      expect(a.style.getPropertyValue("--fill")).toBe("0");
      window.dispatchEvent(new CustomEvent("beforeprint"));
      expect(a.style.getPropertyValue("--fill")).toBe("0.3");
    });

    it("leaves every bar full when motion is reduced", () => {
      mockMotion(true);
      const a = bar("0.6");
      fillOnView([a]);
      expect(a.style.getPropertyValue("--s")).toBe("0.6");
    });

    it("fills every bar at once when stopped", () => {
      const a = bar("0.6");
      const stop = fillOnView([a]);
      stop();
      expect(a.style.getPropertyValue("--s")).toBe("0.6");
    });

    it("keeps a share the component wrote while the bar waited", () => {
      const a = bar("0.6");
      const b = bar("0.5");
      const stop = fillOnView([a, b]);
      observers[0].see(a.parentElement, 1);
      a.style.setProperty("--s", "0.3");
      runFrames();
      expect(a.style.getPropertyValue("--s")).toBe("0.3");
      b.style.setProperty("--s", "0.2");
      stop();
      expect(b.style.getPropertyValue("--s")).toBe("0.2");
    });

    it("waits a tick per frame where requestAnimationFrame is missing", () => {
      const original = window.requestAnimationFrame;
      window.requestAnimationFrame = undefined;
      const a = bar("0.4");
      fillOnView([a]);
      observers[0].see(a.parentElement, 1);
      jest.advanceTimersByTime(40);
      expect(a.style.getPropertyValue("--s")).toBe("0.4");
      window.requestAnimationFrame = original;
    });
  });

  describe("componentBlocks", () => {
    it("lists the outermost c- components inside each root, in order", () => {
      const section = document.createElement("div");
      const column = document.createElement("div");
      const hero = document.createElement("c-hero-banner");
      hero.appendChild(document.createElement("c-pill"));
      column.append(
        hero,
        document.createElement("p"),
        document.createElement("c-case-study-grid")
      );
      section.appendChild(column);
      const direct = document.createElement("c-footer");
      const blocks = componentBlocks([section, direct, null]);
      expect(blocks.map((b) => b.tagName.toLowerCase())).toEqual([
        "c-hero-banner",
        "c-case-study-grid",
        "c-footer"
      ]);
    });

    it("answers an empty list for no roots", () => {
      expect(componentBlocks()).toEqual([]);
    });
  });
});
