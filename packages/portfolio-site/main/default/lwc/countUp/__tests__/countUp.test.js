/**
 * @description       : Unit tests for countUp: splitting a figure around its first whole number,
 *                      the text for each frame with the words kept, which figures can count, and
 *                      the watcher that counts once after a scroll and never under reduced
 *                      motion, at the top of the page, or without IntersectionObserver.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @Created           : 12/08/2026
 **/
import {
  splitFigure,
  figureAt,
  canCount,
  watchCountUp,
  COUNT_MS
} from "c/countUp";

describe("c/countUp figures", () => {
  it("splits a figure around its first whole number", () => {
    expect(splitFigure("646 Apex tests")).toEqual({
      before: "",
      value: 646,
      after: " Apex tests",
      grouped: false
    });
    expect(splitFigure("1,234")).toEqual({
      before: "",
      value: 1234,
      after: "",
      grouped: true
    });
    expect(splitFigure("$12 a month").before).toBe("$");
  });

  it("gives nothing for text with no number, a decimal, or no text", () => {
    expect(splitFigure("none")).toBeNull();
    expect(splitFigure("98.5%")).toBeNull();
    expect(splitFigure(null)).toBeNull();
    expect(splitFigure(42)).toBeNull();
  });

  it("draws the number part way through, in the same format, with the words kept", () => {
    expect(figureAt("646 Apex tests", 0)).toBe("0 Apex tests");
    expect(figureAt("646 Apex tests", 0.5)).toBe("323 Apex tests");
    expect(figureAt("1,234", 0.5)).toBe("617");
    expect(figureAt("12,000 runs", 1)).toBe("12,000 runs");
    expect(figureAt("12,000 runs", 0.5)).toBe("6,000 runs");
    expect(figureAt("no number", 0.3)).toBe("no number");
    expect(figureAt("9 objects", 7)).toBe("9 objects");
  });

  it("counts only a number above zero", () => {
    expect(canCount("$0")).toBe(false);
    expect(canCount("text")).toBe(false);
    expect(canCount("33")).toBe(true);
  });
});

describe("c/countUp watcher", () => {
  const originalObserver = window.IntersectionObserver;
  const originalFrame = window.requestAnimationFrame;
  const originalMatchMedia = window.matchMedia;
  let observers;
  let frames;

  beforeEach(() => {
    observers = [];
    frames = [];
    window.IntersectionObserver = jest.fn((callback) => {
      const observer = { callback, observe: jest.fn(), disconnect: jest.fn() };
      observers.push(observer);
      return observer;
    });
    window.requestAnimationFrame = jest.fn((fn) => {
      frames.push(fn);
      return frames.length;
    });
    window.cancelAnimationFrame = jest.fn();
    window.matchMedia = jest.fn(() => ({ matches: false }));
    window.scrollY = 200;
  });

  afterEach(() => {
    window.IntersectionObserver = originalObserver;
    window.requestAnimationFrame = originalFrame;
    window.matchMedia = originalMatchMedia;
    window.scrollY = 0;
  });

  it("counts once when the target comes into view after a scroll, easing to the end", () => {
    const target = document.createElement("div");
    const onFrame = jest.fn();
    watchCountUp(target, onFrame);
    expect(observers[0].observe).toHaveBeenCalledWith(target);
    observers[0].callback([{ isIntersecting: false }]);
    expect(onFrame).not.toHaveBeenCalled();
    observers[0].callback([{ isIntersecting: true }]);
    expect(observers[0].disconnect).toHaveBeenCalled();
    expect(onFrame).toHaveBeenLastCalledWith(0, true);
    frames.shift()(100);
    frames.shift()(100 + COUNT_MS / 2);
    const [progress, counting] = onFrame.mock.calls.at(-1);
    expect(counting).toBe(true);
    expect(progress).toBeCloseTo(0.875, 3);
    frames.shift()(100 + COUNT_MS);
    expect(onFrame).toHaveBeenLastCalledWith(1, false);
    expect(frames).toHaveLength(0);
  });

  it("leaves the figure alone when it is on screen before any scroll", () => {
    window.scrollY = 0;
    const onFrame = jest.fn();
    watchCountUp(document.createElement("div"), onFrame);
    observers[0].callback([{ isIntersecting: true }]);
    expect(onFrame).not.toHaveBeenCalled();
  });

  it("does nothing under reduced motion or without IntersectionObserver", () => {
    window.matchMedia = jest.fn(() => ({ matches: true }));
    watchCountUp(document.createElement("div"), jest.fn());
    expect(observers).toHaveLength(0);
    window.matchMedia = jest.fn(() => ({ matches: false }));
    window.IntersectionObserver = undefined;
    expect(() =>
      watchCountUp(document.createElement("div"), jest.fn())()
    ).not.toThrow();
  });

  it("stops a count under way and settles on the real figure", () => {
    const onFrame = jest.fn();
    const stop = watchCountUp(document.createElement("div"), onFrame);
    observers[0].callback([{ isIntersecting: true }]);
    stop();
    expect(window.cancelAnimationFrame).toHaveBeenCalled();
    expect(onFrame).toHaveBeenLastCalledWith(1, false);
  });
});
