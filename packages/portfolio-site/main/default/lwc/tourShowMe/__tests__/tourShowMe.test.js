import {
  ANCHOR_ATTRIBUTE,
  FLASH_MS,
  SHOW_ME_EVENT,
  flashAnchor,
  onShowMe,
  revealAnchor,
  showMe
} from "c/tourShowMe";

function setMotion(reduced) {
  window.matchMedia = jest.fn().mockImplementation((query) => ({
    matches: reduced && query === "(prefers-reduced-motion: reduce)",
    media: query,
    addEventListener: jest.fn(),
    removeEventListener: jest.fn()
  }));
}

describe("c/tourShowMe flash", () => {
  const realMatchMedia = window.matchMedia;

  afterEach(() => {
    window.matchMedia = realMatchMedia;
  });

  function anchored() {
    const host = document.createElement("div");
    const button = document.createElement("button");
    button.setAttribute(ANCHOR_ATTRIBUTE, "");
    button.scrollIntoView = jest.fn();
    button.focus = jest.fn();
    button.animate = jest.fn();
    host.appendChild(button);
    document.body.appendChild(host);
    return { host, button };
  }

  it("rings the shown control once in the site accent under full motion", () => {
    setMotion(false);
    const { host, button } = anchored();
    button.style.setProperty("--pf-accent", "#60a5fa");
    expect(revealAnchor(host)).toBe(true);
    expect(button.animate).toHaveBeenCalledTimes(1);
    const [frames, timing] = button.animate.mock.calls[0];
    expect(timing).toEqual({ duration: FLASH_MS, easing: "ease" });
    expect(FLASH_MS).toBe(1600);
    expect(frames[1]).toEqual({
      boxShadow: "0 0 0 4px color-mix(in srgb, #60a5fa 45%, transparent)",
      offset: 0.3
    });
    expect(frames[0].boxShadow).toBe(frames[2].boxShadow);
    host.remove();
  });

  it("falls back to the light accent where the element reads none", () => {
    setMotion(false);
    const { host, button } = anchored();
    flashAnchor(button);
    expect(button.animate.mock.calls[0][0][1].boxShadow).toContain("#2563eb");
    host.remove();
  });

  it("does not ring anything when motion is reduced, and still shows the control", () => {
    setMotion(true);
    const { host, button } = anchored();
    expect(revealAnchor(host)).toBe(true);
    expect(button.focus).toHaveBeenCalled();
    expect(button.animate).not.toHaveBeenCalled();
    host.remove();
  });

  it("answers false without an element or element.animate, and when animate throws", () => {
    setMotion(false);
    expect(flashAnchor(null)).toBe(false);
    expect(flashAnchor(document.createElement("div"))).toBe(false);
    const broken = document.createElement("div");
    broken.animate = () => {
      throw new Error("no");
    };
    expect(flashAnchor(broken)).toBe(false);
  });
});

describe("c/tourShowMe", () => {
  it("sends the stop letter, upper case, on the document", () => {
    const listener = jest.fn();
    document.addEventListener(SHOW_ME_EVENT, listener);
    expect(showMe("c")).toBe(true);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener.mock.calls[0][0].detail).toEqual({ stop: "C" });
    document.removeEventListener(SHOW_ME_EVENT, listener);
  });

  it("sends nothing without a stop", () => {
    const listener = jest.fn();
    document.addEventListener(SHOW_ME_EVENT, listener);
    expect(showMe("")).toBe(false);
    expect(showMe(undefined)).toBe(false);
    expect(listener).not.toHaveBeenCalled();
    document.removeEventListener(SHOW_ME_EVENT, listener);
  });

  it("calls back only for its own stop, until it is removed", () => {
    const callback = jest.fn();
    const stop = onShowMe("D", callback);
    showMe("C");
    expect(callback).not.toHaveBeenCalled();
    showMe("D");
    expect(callback).toHaveBeenCalledTimes(1);
    stop();
    showMe("D");
    expect(callback).toHaveBeenCalledTimes(1);
  });

  it("returns a harmless remover for a bad call", () => {
    expect(() => onShowMe("A")()).not.toThrow();
    expect(() => onShowMe(undefined, jest.fn())()).not.toThrow();
  });

  it("scrolls to and focuses the marked element without a second scroll", () => {
    const host = document.createElement("div");
    const button = document.createElement("button");
    button.setAttribute(ANCHOR_ATTRIBUTE, "");
    button.scrollIntoView = jest.fn();
    button.focus = jest.fn();
    host.appendChild(button);
    expect(revealAnchor(host)).toBe(true);
    expect(button.scrollIntoView).toHaveBeenCalledWith(
      expect.objectContaining({ block: "center" })
    );
    expect(button.focus).toHaveBeenCalledWith({ preventScroll: true });
  });

  it("answers false when there is no anchor or no template", () => {
    expect(revealAnchor(document.createElement("div"))).toBe(false);
    expect(revealAnchor(null)).toBe(false);
  });
});
