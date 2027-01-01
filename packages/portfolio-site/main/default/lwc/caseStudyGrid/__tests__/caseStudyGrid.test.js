/**
 * @description       : Unit tests for caseStudyGrid: the first three rows as cards in order, the
 *                      whose work, title, headline and my part lines, the picture for each figure
 *                      key, links on and off the site, a card with no safe link hidden, the link
 *                      and seen events, the number that counts up and the bars that grow, nothing at all on an empty or failed read, and the
 *                      case-studies anchor with its scroll and focus.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @Created           : 10/26/2026
 **/
import { jumpTo } from "c/sectionJump";
import { createElement } from "@lwc/engine-dom";
import CaseStudyGrid, {
  isShownCase,
  groupLeadingNumber
} from "c/caseStudyGrid";
import getHomeCaseStudies from "@salesforce/apex/ProjectCardController.getHomeCaseStudies";
import { trackEvent } from "c/analyticsService";

jest.mock(
  "@salesforce/apex/ProjectCardController.getHomeCaseStudies",
  () => {
    const { createApexTestWireAdapter } = require("@salesforce/sfdx-lwc-jest");
    return { default: createApexTestWireAdapter(jest.fn()) };
  },
  { virtual: true }
);

jest.mock(
  "@salesforce/community/basePath",
  () => ({ __esModule: true, default: "/portfolio" }),
  { virtual: true }
);

jest.mock(
  "c/analyticsService",
  () => ({
    __esModule: true,
    trackEvent: jest.fn(),
    EVENTS: {
      CASE_STUDY_LINK_FOLLOWED: "case_study_link_followed",
      CASE_STUDIES_SEEN: "case_studies_seen"
    }
  }),
  { virtual: true }
);

const CARDS = [
  {
    key: "b",
    title: "  Choosing the right platform for a literacy nonprofit  ",
    clientLine: "Adult literacy nonprofit · freelance",
    headlineMetric: "$0",
    headlineLabel: "software license cost for 10 staff users",
    challenge: "  A small staff needed one system.  ",
    solution: "Chose donated licenses.",
    businessValue: "Ten staff users on donated licenses.",
    liveUrl: "https://ryanbumstead.com/nonprofit-solutions",
    tags: ["NPSP", " Platform selection ", "", "Cost"],
    myPart: "  Test my part  ",
    contextLine: "Test context",
    decisionLine: "Test decision",
    figureKey: "literacy-platform"
  },
  {
    key: "a",
    title: "An employer hub for an education provider",
    clientLine: null,
    headlineMetric: "9 objects",
    headlineLabel: null,
    challenge: "Partners had no single front door.",
    solution: null,
    businessValue: "One home per partner.",
    liveUrl: "/business-architecture",
    tags: []
  },
  {
    key: "e",
    title: "Building this site as a production org",
    clientLine: "Personal project · open source",
    headlineMetric: "1000 Apex tests",
    headlineLabel: "passing at the last successful deploy",
    challenge: "A resume gives a reviewer nothing to check.",
    solution: "This site is its own delivery evidence.",
    businessValue: "The numbers change when the pipeline does.",
    liveUrl: "/delivery",
    tags: null
  }
];

// The script URL is the input under test, proving a card with no safe link never shows.
const UNSAFE = {
  key: "u",
  title: "A card with an unsafe link",
  // eslint-disable-next-line no-script-url
  liveUrl: "javascript:alert(1)"
};

function projects(count) {
  return Array.from({ length: count }, (_, i) => ({
    key: `k${i}`,
    title: `Project ${i + 1}`,
    liveUrl: "/delivery"
  }));
}

function render() {
  const element = createElement("c-case-study-grid", { is: CaseStudyGrid });
  document.body.appendChild(element);
  return element;
}

function flush() {
  return Promise.resolve();
}

function text(node) {
  return node.textContent.replace(/\s+/g, " ").trim();
}

function cards(element) {
  return Array.from(element.shadowRoot.querySelectorAll('[data-id="card"]'));
}

describe("c-case-study-grid", () => {
  const originalMatchMedia = window.matchMedia;

  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    window.matchMedia = originalMatchMedia;
    window.location.hash = "";
    jest.clearAllMocks();
  });

  it("reads getHomeCaseStudies, which takes no parameters", () => {
    render();
    expect(getHomeCaseStudies.getLastConfig()).toEqual({});
  });

  it("renders nothing and no anchor before the read, on empty, null or an error", async () => {
    const element = render();
    const empty = () =>
      element.shadowRoot.querySelector("section") === null &&
      !element.hasAttribute("id");
    expect(empty()).toBe(true);

    getHomeCaseStudies.emit([]);
    await flush();
    expect(empty()).toBe(true);

    getHomeCaseStudies.emit(CARDS);
    await flush();
    expect(empty()).toBe(false);
    expect(element.getAttribute("id")).toBe("case-studies");

    getHomeCaseStudies.emit(null);
    await flush();
    expect(empty()).toBe(true);

    getHomeCaseStudies.emit(CARDS);
    await flush();
    getHomeCaseStudies.error();
    await flush();
    expect(empty()).toBe(true);
  });

  it("puts thousands separators on a leading whole number and leaves the rest alone", () => {
    expect(groupLeadingNumber("1701 Apex tests")).toBe("1,701 Apex tests");
    expect(groupLeadingNumber("12345")).toBe("12,345");
    expect(groupLeadingNumber("1,691 Apex tests")).toBe("1,691 Apex tests");
    expect(groupLeadingNumber("999 tests")).toBe("999 tests");
    expect(groupLeadingNumber("$0")).toBe("$0");
    expect(groupLeadingNumber("9 production deploys")).toBe(
      "9 production deploys"
    );
  });

  it("shows the number with its label and nothing before it, the number only with its label, and the number only with its label, and the client line only when set", async () => {
    const element = render();
    getHomeCaseStudies.emit(CARDS);
    await flush();
    const [first, second, third] = cards(element);
    expect(text(first.querySelector('[data-id="metric"]'))).toBe(
      "$0 software license cost for 10 staff users"
    );
    expect(second.querySelector('[data-id="metric"]')).toBeNull();
    expect(text(third.querySelector('[data-id="metric"]'))).toBe(
      "1,000 Apex tests passing at the last successful deploy"
    );
    expect(text(first.querySelector('[data-id="client"]'))).toBe(
      "Adult literacy nonprofit · freelance · private"
    );
    expect(second.querySelector('[data-id="client"]')).toBeNull();
  });

  it("keeps the client line's separator with the word after it, so a wrapped line never ends on a dot", async () => {
    const element = render();
    getHomeCaseStudies.emit(CARDS);
    await flush();
    const [first] = cards(element);
    const nbsp = String.fromCharCode(160);
    expect(first.querySelector('[data-id="client"]').textContent).toBe(
      `Adult literacy nonprofit ·${nbsp}freelance ·${nbsp}private`
    );
  });

  it("ends the client line in private for private client work only, and says so when the line is blank", async () => {
    const element = render();
    getHomeCaseStudies.emit([
      { ...CARDS[0], clientLine: "  " },
      {
        ...CARDS[1],
        clientLine: "Reference architecture",
        figureKey: "employer-hub"
      },
      { ...CARDS[2], figureKey: "site-org" }
    ]);
    await flush();
    const [first, second, third] = cards(element);
    expect(text(first.querySelector('[data-id="client"]'))).toBe(
      "Private client work"
    );
    expect(text(second.querySelector('[data-id="client"]'))).toBe(
      "Reference architecture · private"
    );
    expect(text(third.querySelector('[data-id="client"]'))).toBe(
      "Personal project · open source"
    );
    expect(element.shadowRoot.querySelector("span.tag")).toBeNull();
  });

  it("shows no blocks, no topic chips, no status pill and one link on a card", async () => {
    const element = render();
    getHomeCaseStudies.emit(CARDS);
    await flush();
    cards(element).forEach((card) => {
      expect(card.querySelector("dl")).toBeNull();
      expect(card.querySelector(".tags")).toBeNull();
      expect(card.querySelectorAll("a")).toHaveLength(1);
      expect(card.querySelector(".status")).toBeNull();
      expect(text(card)).not.toMatch(/Live – Demo|Active Development/);
    });
  });

  it("hides a card with no link or an unsafe one, and shows nothing when none can show", async () => {
    const element = render();
    getHomeCaseStudies.emit([UNSAFE, { key: "n", title: "No link" }, ...CARDS]);
    await flush();
    expect(cards(element)).toHaveLength(3);
    expect(text(cards(element)[0].querySelector("h3"))).toBe(
      "Choosing the right platform for a literacy nonprofit"
    );
    getHomeCaseStudies.emit([UNSAFE]);
    await flush();
    expect(element.shadowRoot.querySelector("section")).toBeNull();
    expect(element.hasAttribute("id")).toBe(false);
  });

  it("decides which rows can show by a title and a safe link", () => {
    expect(isShownCase(CARDS[0])).toBe(true);
    expect(isShownCase(CARDS[1])).toBe(true);
    expect(isShownCase(UNSAFE)).toBe(false);
    expect(isShownCase({ title: "x" })).toBe(false);
    expect(isShownCase({ title: " ", liveUrl: "/docs" })).toBe(false);
    expect(isShownCase(null)).toBe(false);
  });

  it("gives each card one Read the case study link, to an https address or a site path", async () => {
    const element = render();
    getHomeCaseStudies.emit(CARDS);
    await flush();
    const [first, second, third] = cards(element);
    const link = first.querySelector('[data-id="card-button"]');
    expect(link.getAttribute("href")).toBe(
      "https://ryanbumstead.com/nonprofit-solutions"
    );
    expect(text(link)).toBe("Read the case study");
    expect(link.getAttribute("target")).toBeNull();
    expect(link.getAttribute("aria-label")).toBe(
      "Read the case study: Choosing the right platform for a literacy nonprofit"
    );
    expect(
      second.querySelector('[data-id="card-button"]').getAttribute("href")
    ).toBe("/portfolio/business-architecture");
    expect(
      third.querySelector('[data-id="card-button"]').getAttribute("href")
    ).toBe("/portfolio/delivery");
  });

  it("draws each card link as a plain text link, so the section holds no buttons", async () => {
    const element = render();
    getHomeCaseStudies.emit(CARDS);
    await flush();
    const links = Array.from(
      element.shadowRoot.querySelectorAll('[data-id="card-button"]')
    );
    expect(links).toHaveLength(3);
    links.forEach((link) => {
      expect(link.classList.contains("card-link")).toBe(true);
      expect(link.classList.contains("nc-button")).toBe(false);
    });
    expect(element.shadowRoot.querySelectorAll(".nc-button")).toHaveLength(0);
  });

  it("sends case_study_link_followed with the title, position, total and featured tier", async () => {
    const element = render();
    getHomeCaseStudies.emit(CARDS);
    await flush();
    const link = cards(element)[1].querySelector('[data-id="card-button"]');
    link.addEventListener("click", (event) => event.preventDefault());
    link.click();
    expect(trackEvent).toHaveBeenCalledTimes(1);
    expect(trackEvent).toHaveBeenCalledWith("case_study_link_followed", {
      name: "An employer hub for an education provider",
      position: 2,
      total: 3,
      tier: "featured"
    });
  });

  it("reveals its heading on request: scroll and focus, smooth unless reduced", async () => {
    const element = render();
    expect(element.revealHeading(false)).toBe(false);
    getHomeCaseStudies.emit(CARDS);
    await flush();
    const heading = element.shadowRoot.querySelector(
      '[data-id="case-heading"]'
    );
    heading.scrollIntoView = jest.fn();
    expect(element.revealHeading(false)).toBe(true);
    expect(heading.scrollIntoView).toHaveBeenCalledWith({
      behavior: "smooth",
      block: "start"
    });
    expect(element.shadowRoot.activeElement).toBe(heading);
    element.revealHeading(true);
    expect(heading.scrollIntoView).toHaveBeenLastCalledWith({
      behavior: "auto",
      block: "start"
    });
  });

  it("moves to its heading when the address changes to #case-studies", async () => {
    window.matchMedia = jest.fn(() => ({
      matches: true,
      addEventListener: jest.fn(),
      removeEventListener: jest.fn()
    }));
    const element = render();
    getHomeCaseStudies.emit(CARDS);
    await flush();
    const heading = element.shadowRoot.querySelector(
      '[data-id="case-heading"]'
    );
    heading.scrollIntoView = jest.fn();
    window.location.hash = "case-studies";
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    expect(heading.scrollIntoView).toHaveBeenCalledWith({
      behavior: "auto",
      block: "start"
    });
    expect(element.shadowRoot.activeElement).toBe(heading);
  });

  it("moves to its heading once its cards render when the page opened on #case-studies", async () => {
    window.location.hash = "case-studies";
    const scroll = jest.fn();
    const original = window.HTMLElement.prototype.scrollIntoView;
    window.HTMLElement.prototype.scrollIntoView = scroll;
    try {
      const element = render();
      getHomeCaseStudies.emit(CARDS);
      await flush();
      await flush();
      expect(scroll).toHaveBeenCalledTimes(1);
      expect(element.shadowRoot.activeElement).toBe(
        element.shadowRoot.querySelector('[data-id="case-heading"]')
      );
    } finally {
      window.HTMLElement.prototype.scrollIntoView = original;
    }
  });
});

describe("c-case-study-grid case_studies_seen", () => {
  const OriginalObserver = window.IntersectionObserver;
  let observers;

  beforeEach(() => {
    observers = [];
    window.IntersectionObserver = jest.fn((callback) => {
      const observer = {
        callback,
        observe: jest.fn(),
        unobserve: jest.fn(),
        disconnect: jest.fn()
      };
      observers.push(observer);
      return observer;
    });
  });

  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    window.IntersectionObserver = OriginalObserver;
    jest.clearAllMocks();
  });

  function entry(ratio, shownHeight, windowHeight) {
    return {
      isIntersecting: ratio > 0 || shownHeight > 0,
      intersectionRatio: ratio,
      intersectionRect: { height: shownHeight },
      rootBounds: { height: windowHeight }
    };
  }

  it("sends nothing until half the section is on screen, then once", async () => {
    const element = render();
    getHomeCaseStudies.emit(CARDS);
    await flush();
    expect(observers[0].observe).toHaveBeenCalledWith(
      element.shadowRoot.querySelector("section")
    );
    observers[0].callback([entry(0.2, 100, 800)]);
    expect(trackEvent).not.toHaveBeenCalled();
    observers[0].callback([entry(0.5, 400, 800)]);
    observers[0].callback([entry(0.9, 700, 800)]);
    expect(trackEvent).toHaveBeenCalledTimes(1);
    expect(trackEvent).toHaveBeenCalledWith("case_studies_seen", {
      total: 3,
      featured: 3
    });
    expect(observers[0].disconnect).toHaveBeenCalled();
  });

  it("counts half the window as half a section that is taller than the window", async () => {
    render();
    getHomeCaseStudies.emit(CARDS);
    await flush();
    observers[0].callback([entry(0.3, 450, 844)]);
    expect(trackEvent).toHaveBeenCalledTimes(1);
  });

  it("sends nothing without IntersectionObserver", async () => {
    window.IntersectionObserver = undefined;
    const element = render();
    getHomeCaseStudies.emit(CARDS);
    await flush();
    expect(trackEvent).not.toHaveBeenCalled();
    expect(element.shadowRoot.querySelector("section")).not.toBeNull();
  });

  it("does not watch an empty read", async () => {
    render();
    getHomeCaseStudies.emit([]);
    await flush();
    expect(window.IntersectionObserver).not.toHaveBeenCalled();
  });
});

describe("c-case-study-grid contents pills", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
  });

  const mountForJump = () =>
    (async () => {
      const element = render();
      getHomeCaseStudies.emit(CARDS);
      await flush();
      return element;
    })();

  it("scrolls to and focuses the case-studies section when a pill asks for it", async () => {
    const element = await mountForJump();
    const target = element.shadowRoot.querySelector(
      '[data-section="case-studies"]'
    );
    expect(target).not.toBeNull();
    target.scrollIntoView = jest.fn();
    const focus = jest.spyOn(target, "focus");
    expect(jumpTo("case-studies")).toBe(true);
    expect(target.scrollIntoView).toHaveBeenCalledWith(
      expect.objectContaining({ block: "start" })
    );
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
    expect(target.getAttribute("tabindex")).toBe("-1");
  });

  it("stops listening for a jump once it is removed", async () => {
    const element = await mountForJump();
    const target = element.shadowRoot.querySelector(
      '[data-section="case-studies"]'
    );
    target.scrollIntoView = jest.fn();
    document.body.removeChild(element);
    jumpTo("case-studies");
    expect(target.scrollIntoView).not.toHaveBeenCalled();
  });
});

describe("c-case-study-grid cards", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
  });

  async function shown(rows) {
    const element = render();
    getHomeCaseStudies.emit(rows);
    await flush();
    return element;
  }

  it("shows the first three rows that can show, in the order sent", async () => {
    const element = await shown([UNSAFE, ...projects(7)]);
    expect(
      cards(element).map((card) => text(card.querySelector("h3")))
    ).toEqual(["Project 1", "Project 2", "Project 3"]);
  });

  it("reads whose work, title, headline with its caption, then my part", async () => {
    const [first] = cards(await shown(CARDS));
    expect(text(first.querySelector("article"))).toBe(
      "Adult literacy nonprofit · freelance · private Choosing the right platform for a literacy nonprofit $0 software license cost for 10 staff users My part: Test my part Read the case study"
        .replace("private Choosing", "privateChoosing")
        .replace("nonprofit $0", "nonprofit$0")
        .replace("users My", "usersMy")
        .replace("part Read", "partRead")
    );
  });

  it("does not say private twice", async () => {
    const [first] = cards(
      await shown([
        {
          ...CARDS[0],
          clientLine: "Adult literacy nonprofit · private client"
        }
      ])
    );
    expect(text(first.querySelector('[data-id="client"]'))).toBe(
      "Adult literacy nonprofit · private client"
    );
  });

  it("opens a link that leaves the site in a new tab and says so", async () => {
    const [card] = cards(
      await shown([{ ...CARDS[1], liveUrl: "https://example.com/k12" }])
    );
    const link = card.querySelector('[data-id="card-button"]');
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    expect(link.getAttribute("aria-label")).toBe(
      "Read the case study: An employer hub for an education provider, opens in a new tab"
    );
  });

  it("treats an address that only starts like my domain as another site", async () => {
    const [card] = cards(
      await shown([
        { ...CARDS[1], liveUrl: "https://ryanbumstead.com.example.com/x" }
      ])
    );
    expect(
      card.querySelector('[data-id="card-button"]').getAttribute("target")
    ).toBe("_blank");
  });

  it("names every figure of a picture in its label, and draws none for an unknown key", async () => {
    const element = await shown([
      CARDS[0],
      { ...CARDS[1], figureKey: "k12-admissions" },
      { ...CARDS[2], figureKey: "cloudflare-move" }
    ]);
    expect(
      Array.from(
        element.shadowRoot.querySelectorAll('[data-id="card-art"]')
      ).map((art) => [art.getAttribute("role"), art.getAttribute("aria-label")])
    ).toEqual([
      [
        "img",
        "Weighted scores out of 330. NPSP and PMM 268, Nonprofit Cloud 260, Education Cloud 152."
      ],
      [
        "img",
        "Admissions lifecycle: Inquiry, Prospect, Applicant, Submitted, Under review, Decision, Enrolled."
      ],
      [
        "img",
        "Mobile load time in lab tests. Experience Cloud 7.57 to 10.62 seconds. Cloudflare Pages 2.22 to 2.92 seconds."
      ]
    ]);
    const other = await shown([{ ...CARDS[1], figureKey: "toString" }]);
    expect(other.shadowRoot.querySelector('[data-id="card-art"]')).toBeNull();
  });
});

describe("c-case-study-grid motion", () => {
  const realObserver = window.IntersectionObserver;
  const realMatchMedia = window.matchMedia;
  let watched;
  let frames;

  function motion(reduced) {
    window.matchMedia = jest.fn((query) => ({
      matches: reduced && query === "(prefers-reduced-motion: reduce)",
      addEventListener: jest.fn(),
      removeEventListener: jest.fn()
    }));
  }

  /** Reports an element as fully on screen to whatever watches it. */
  function see(target) {
    (watched.get(target) || []).forEach((callback) =>
      callback([{ target, isIntersecting: true, intersectionRatio: 1 }])
    );
  }

  beforeEach(() => {
    watched = new Map();
    frames = [];
    window.IntersectionObserver = class {
      constructor(callback) {
        this.callback = callback;
      }

      observe(target) {
        watched.set(target, [...(watched.get(target) || []), this.callback]);
      }

      unobserve() {}

      disconnect() {}
    };
    motion(false);
    jest.spyOn(window, "requestAnimationFrame").mockImplementation((fn) => {
      frames.push(fn);
      return frames.length;
    });
    window.scrollY = 400;
  });

  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    window.IntersectionObserver = realObserver;
    window.matchMedia = realMatchMedia;
    window.scrollY = 0;
    jest.restoreAllMocks();
  });

  async function shownCards() {
    const element = render();
    getHomeCaseStudies.emit(CARDS);
    await flush();
    return cards(element);
  }

  it("counts one card's number up when that number comes into view, and ends on the real one", async () => {
    const [first, , third] = await shownCards();
    const metric = third.querySelector('[data-id="metric"]');
    see(metric);
    await flush();
    const live = metric.querySelector(".count-live");
    expect(live.textContent).toBe("0 Apex tests");
    expect(live.getAttribute("aria-hidden")).toBe("true");
    expect(metric.querySelector(".count-final").textContent).toBe(
      "1,000 Apex tests"
    );
    expect(first.querySelector(".count-live")).toBeNull();
    frames.shift()(0);
    frames.shift()(900);
    await flush();
    expect(metric.querySelector(".count-live")).toBeNull();
    expect(metric.querySelector(".count-hidden")).toBeNull();
  });

  it("grows the bars in a picture once their track comes into view", async () => {
    const [first] = await shownCards();
    const bars = Array.from(first.querySelectorAll(".fill"));
    expect(bars).toHaveLength(3);
    const shares = () => bars.map((bar) => bar.style.getPropertyValue("--s"));
    expect(shares()).toEqual(["0", "0", "0"]);
    bars.forEach((bar) => see(bar.parentElement));
    while (frames.length) {
      frames.shift()(0);
    }
    expect(shares()).toEqual(["1", "1", "1"]);
  });

  it("holds still, with every number and bar in full, when motion is reduced", async () => {
    motion(true);
    const [first, , third] = await shownCards();
    const metric = third.querySelector('[data-id="metric"]');
    see(metric);
    await flush();
    expect(metric.querySelector(".count-live")).toBeNull();
    first
      .querySelectorAll(".fill")
      .forEach((bar) => expect(bar.style.getPropertyValue("--s")).toBe("1"));
  });
});
