/**
 * @description       : Unit tests for how portfolioThemeLayout fetches the Ask bubble: on the
 *                      static site only, after the first text shows and the browser is idle, never
 *                      once the page is gone, and with a page that still works when it fails.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @trailhead         : https://www.salesforce.com/trailblazer/rbumstead
 * @Created           : 12/24/2026
 **/
import { createElement } from "@lwc/engine-dom";
import Layout, { ASK_IDLE_LIMIT_MS } from "c/portfolioThemeLayout";

jest.mock(
  "lightning/navigation",
  () => {
    const {
      createTestWireAdapter
    } = require("@salesforce/wire-service-jest-util");
    return {
      __esModule: true,
      CurrentPageReference: createTestWireAdapter(jest.fn())
    };
  },
  { virtual: true }
);

jest.mock(
  "@salesforce/community/basePath",
  () => ({ __esModule: true, default: "" }),
  { virtual: true }
);

jest.mock(
  "@salesforce/apex/SiteRedirectController.getRedirect",
  () => ({ __esModule: true, default: jest.fn(() => Promise.resolve(null)) }),
  { virtual: true }
);

// Read each time, so one file covers both hosts. It is a global because the layout reads it
// while its own import runs, before anything declared here exists.
globalThis.mockIsStatic = true;
jest.mock("c/siteHost", () => ({
  __esModule: true,
  get IS_STATIC() {
    return globalThis.mockIsStatic;
  }
}));

let mockAskDown = false;
let mockAskFetches = 0;
jest.mock("c/askBubble", () => {
  mockAskFetches += 1;
  if (mockAskDown) {
    throw new Error("The file could not be fetched.");
  }
  return jest.requireActual("c/askBubble");
});

const bubble = (element) =>
  element.shadowRoot.querySelector('[data-id="ask-bubble"]');

async function settle() {
  for (let i = 0; i < 6; i++) {
    await Promise.resolve();
  }
}

describe("c-portfolio-theme-layout Ask bubble", () => {
  let idle;
  let observers;

  /** Tells every live observer that the browser put something on screen. */
  function paint(name = "first-contentful-paint") {
    observers.slice().forEach((observer) =>
      observer.run({
        getEntriesByName: (wanted) => (wanted === name ? [{ name }] : [])
      })
    );
  }

  function show() {
    const element = createElement("c-portfolio-theme-layout", { is: Layout });
    document.body.appendChild(element);
    return element;
  }

  async function paintAndIdle() {
    paint();
    await runIdle();
  }

  async function runIdle() {
    idle.splice(0).forEach((entry) => entry.callback());
    await settle();
  }

  beforeEach(() => {
    idle = [];
    observers = [];
    window.PerformanceObserver = class {
      static supportedEntryTypes = ["paint", "resource"];
      constructor(run) {
        this.run = run;
      }
      observe(options) {
        this.options = options;
        observers.push(this);
      }
      disconnect() {
        observers = observers.filter((observer) => observer !== this);
      }
    };
    globalThis.mockIsStatic = true;
    mockAskDown = false;
    mockAskFetches = 0;
    let next = 0;
    window.requestIdleCallback = jest.fn((callback, options) => {
      next += 1;
      idle.push({ id: next, callback, options });
      return next;
    });
    window.cancelIdleCallback = jest.fn((id) => {
      idle = idle.filter((entry) => entry.id !== id);
    });
    window.fetch = jest.fn(() => Promise.reject(new Error("offline")));
  });

  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    delete window.requestIdleCallback;
    delete window.cancelIdleCallback;
    delete window.fetch;
    delete window.PerformanceObserver;
  });

  // First, because a module that has loaded once never fails again.
  it("keeps the page working with no Ask button when the fetch fails", async () => {
    mockAskDown = true;
    const element = show();
    await paintAndIdle();
    expect(mockAskFetches).toBe(1);
    expect(bubble(element)).toBeNull();
    expect(
      element.shadowRoot.querySelector('[data-id="main-content"]')
    ).not.toBeNull();
  });

  it("waits for the first text on screen and then for an idle moment", async () => {
    const element = show();
    await settle();
    expect(observers).toHaveLength(1);
    expect(observers[0].options).toEqual({ type: "paint", buffered: true });
    window.dispatchEvent(new CustomEvent("load"));
    paint("first-paint");
    await settle();
    expect(idle).toHaveLength(0);

    paint();
    await settle();
    expect(observers).toHaveLength(0);
    expect(idle).toHaveLength(1);
    expect(idle[0].options).toEqual({ timeout: ASK_IDLE_LIMIT_MS });
    expect(bubble(element)).toBeNull();

    await runIdle();
    expect(bubble(element)).not.toBeNull();
    expect(bubble(element).bottomSpace).toBe(0);
  });

  it("passes the tour bar's height on", async () => {
    const element = show();
    await paintAndIdle();
    element.shadowRoot
      .querySelector("c-tour-bar")
      .dispatchEvent(new CustomEvent("tourspace", { detail: { height: 72 } }));
    await settle();
    expect(bubble(element).bottomSpace).toBe(72);
  });

  it("does not fetch it once the page is gone", () => {
    const first = show();
    document.body.removeChild(first);
    expect(observers).toHaveLength(0);

    const second = show();
    paint();
    expect(idle).toHaveLength(1);
    document.body.removeChild(second);
    expect(idle).toHaveLength(0);
  });

  it("still fetches it in a browser with no idle callback, or with no paint report", async () => {
    delete window.requestIdleCallback;
    jest.useFakeTimers();
    try {
      const first = show();
      paint();
      expect(bubble(first)).toBeNull();
      jest.advanceTimersByTime(0);
      await settle();
      expect(bubble(first)).not.toBeNull();

      delete window.PerformanceObserver;
      const second = show();
      jest.advanceTimersByTime(ASK_IDLE_LIMIT_MS - 1);
      await settle();
      expect(bubble(second)).toBeNull();
      // One tick ends the wait, and one runs the call that stands in for the idle moment.
      jest.advanceTimersByTime(2);
      await settle();
      expect(bubble(second)).not.toBeNull();
    } finally {
      jest.useRealTimers();
    }
  });

  it("never fetches it on the Salesforce site, where it draws nothing", async () => {
    globalThis.mockIsStatic = false;
    const element = show();
    expect(observers).toHaveLength(0);
    await paintAndIdle();
    expect(window.requestIdleCallback).not.toHaveBeenCalled();
    expect(bubble(element)).toBeNull();
  });
});
