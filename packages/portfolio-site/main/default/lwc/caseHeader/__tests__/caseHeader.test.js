/**
 * @description       : Unit tests for caseHeader: what the page intro shows, the figures from the
 *                      view and from each live source, the meta line, the action links, the
 *                      contents pills and their jump, the phone toggle, and tokens only in the CSS.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @Created           : 12/07/2026
 **/
import { readFileSync } from "fs";
import { join } from "path";
import { createElement } from "@lwc/engine-dom";
import CaseHeader, {
  toPairs,
  startingTotals,
  matrixFigures,
  deliveryFigures,
  deployReconciliation,
  testsDay,
  glassopsFigures,
  schemaFigures,
  cardForRoute,
  clientOf
} from "c/caseHeader";
import getStats from "@salesforce/apex/PortfolioStatsController.getStats";
import getMatrix from "@salesforce/apex/DecisionMatrixController.getMatrix";
import getGovernanceEvidence from "@salesforce/apex/GovernanceController.getGovernanceEvidence";
import getSchemaGraph from "@salesforce/apex/SchemaService.getSchemaGraph";
import getHomeCaseStudies from "@salesforce/apex/ProjectCardController.getHomeCaseStudies";
import { SECTION_JUMP_EVENT } from "c/sectionJump";

jest.mock(
  "@salesforce/community/basePath",
  () => ({ __esModule: true, default: "/portfolio" }),
  { virtual: true }
);

jest.mock(
  "@salesforce/apex/PortfolioStatsController.getStats",
  () => ({ __esModule: true, default: jest.fn() }),
  { virtual: true }
);
jest.mock(
  "@salesforce/apex/DecisionMatrixController.getMatrix",
  () => ({ __esModule: true, default: jest.fn() }),
  { virtual: true }
);
jest.mock(
  "@salesforce/apex/GovernanceController.getGovernanceEvidence",
  () => ({ __esModule: true, default: jest.fn() }),
  { virtual: true }
);
jest.mock(
  "@salesforce/apex/SchemaService.getSchemaGraph",
  () => ({ __esModule: true, default: jest.fn() }),
  { virtual: true }
);

jest.mock(
  "@salesforce/apex/ProjectCardController.getHomeCaseStudies",
  () => ({ __esModule: true, default: jest.fn() }),
  { virtual: true }
);

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function mount(props = {}) {
  const element = createElement("c-case-header", { is: CaseHeader });
  Object.assign(element, props);
  document.body.appendChild(element);
  return element;
}

const qa = (element, selector) =>
  Array.from(element.shadowRoot.querySelectorAll(selector));
const text = (node) => node.textContent.replace(/\s+/g, " ").trim();

const stat = (node) =>
  `${text(node.querySelector(".stat-value"))} ${text(node.querySelector(".stat-label"))}`;

const MATRIX = {
  options: [
    { developerName: "a", label: "Option A" },
    { developerName: "b", label: "Option B" },
    { developerName: "c", label: "Option C" }
  ],
  criteria: [
    { developerName: "x", defaultWeight: 10 },
    { developerName: "y", defaultWeight: 6 }
  ],
  scores: [
    { optionName: "a", criterionName: "x", score: 5 },
    { optionName: "a", criterionName: "y", score: 4 },
    { optionName: "b", criterionName: "x", score: 4 },
    { optionName: "b", criterionName: "y", score: 5 },
    { optionName: "c", criterionName: "x", score: 1 },
    { optionName: "c", criterionName: "y", score: 1 }
  ]
};

describe("clientOf", () => {
  it("does not say private twice", () => {
    expect(
      clientOf({
        clientLine: "Adult literacy nonprofit · private client",
        figureKey: "literacy-platform"
      })
    ).toBe("Adult literacy nonprofit ·\u00A0private client");
  });
});

describe("c-case-header", () => {
  beforeEach(() => {
    [
      getStats,
      getMatrix,
      getGovernanceEvidence,
      getSchemaGraph,
      getHomeCaseStudies
    ].forEach((read) => read.mockReset());
  });

  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
  });

  it("draws the eyebrow, the one h1, the lead, the points and the design link", () => {
    const element = mount({
      eyebrow: "Case study",
      heading: "Delivery",
      lead: "How it ships.",
      points: "One | Two",
      designUrl: "/docs?doc=sas"
    });
    const root = element.shadowRoot;
    expect(text(root.querySelector(".case-eyebrow"))).toBe("Case study");
    expect(root.querySelectorAll("h1")).toHaveLength(1);
    expect(text(root.querySelector("h1"))).toBe("Delivery");
    expect(text(root.querySelector(".case-lead"))).toBe("How it ships.");
    expect(qa(element, ".case-points li").map(text)).toEqual(["One", "Two"]);
    const link = root.querySelector('[data-id="design-link"]');
    expect(text(link)).toBe("Read the design");
    expect(link.getAttribute("href")).toBe("/portfolio/docs?doc=sas");
  });

  it.each([
    ["/portfolio/business-architecture", "Pillar · Business Architecture"],
    ["/portfolio/nonprofit-solutions", "Pillar · Solution Architecture"],
    ["/portfolio/delivery", "Pillar · Delivery"]
  ])("names the pillar in place of the view's eyebrow on %s", (path, line) => {
    window.history.pushState({}, "", path);
    try {
      const element = mount({ eyebrow: "Case study", heading: "Case" });
      expect(text(element.shadowRoot.querySelector(".case-eyebrow"))).toBe(
        line
      );
    } finally {
      window.history.pushState({}, "", "/");
    }
  });

  it("keeps the view's eyebrow on a page in no pillar", () => {
    window.history.pushState({}, "", "/portfolio/glassops");
    try {
      const element = mount({ eyebrow: "Case study", heading: "GlassOps" });
      expect(text(element.shadowRoot.querySelector(".case-eyebrow"))).toBe(
        "Case study"
      );
    } finally {
      window.history.pushState({}, "", "/");
    }
  });

  describe("the case title and client from the home card", () => {
    const CARDS = [
      {
        title: "Choosing the right platform for a literacy nonprofit",
        clientLine: "Adult literacy nonprofit · freelance",
        liveUrl: "/nonprofit-solutions",
        figureKey: "literacy-platform"
      },
      {
        title: "Building this site as a production org",
        clientLine: "Personal project · open source",
        liveUrl: "/delivery",
        figureKey: "site-org"
      }
    ];

    afterEach(() => window.history.pushState({}, "", "/"));

    it("titles the page with its card's title and keeps the pillar in the eyebrow", async () => {
      window.history.pushState({}, "", "/portfolio/nonprofit-solutions");
      getHomeCaseStudies.mockResolvedValue(CARDS);
      const element = mount({ eyebrow: "Case study", heading: "Fallback" });
      expect(text(element.shadowRoot.querySelector("h1"))).toBe("Fallback");
      await flush();
      expect(text(element.shadowRoot.querySelector("h1"))).toBe(
        "Choosing the right platform for a literacy nonprofit"
      );
      expect(text(element.shadowRoot.querySelector(".case-eyebrow"))).toBe(
        "Pillar · Solution Architecture"
      );
    });

    it("shows the card's client first, marked private for private work, then the view's pairs", async () => {
      window.history.pushState({}, "", "/portfolio/nonprofit-solutions");
      getHomeCaseStudies.mockResolvedValue(CARDS);
      const element = mount({ heading: "Page", meta: "Status=In testing" });
      await flush();
      expect(qa(element, ".meta-item").map(text)).toEqual([
        "Client Adult literacy nonprofit · freelance · private",
        "Status In testing"
      ]);
    });

    it("keeps the view's heading and shows no client when no card links here or the read fails", async () => {
      window.history.pushState({}, "", "/portfolio/governance");
      getHomeCaseStudies.mockResolvedValue(CARDS);
      const element = mount({ heading: "Governance" });
      await flush();
      expect(text(element.shadowRoot.querySelector("h1"))).toBe("Governance");
      expect(element.shadowRoot.querySelector('[data-id="meta"]')).toBeNull();
      getHomeCaseStudies.mockRejectedValue(new Error("down"));
      const failed = mount({ heading: "Governance" });
      await flush();
      expect(text(failed.shadowRoot.querySelector("h1"))).toBe("Governance");
    });

    it("finds the card by route and words the client", () => {
      expect(cardForRoute(CARDS, "delivery").title).toBe(CARDS[1].title);
      expect(cardForRoute(CARDS, "/portfolio/delivery")).toBeDefined();
      expect(cardForRoute(CARDS, "glassops")).toBeUndefined();
      expect(cardForRoute(undefined, "delivery")).toBeUndefined();
      const stored = [
        { title: "Full address", liveUrl: "https://ryanbumstead.com/delivery" },
        {
          title: "With a query",
          liveUrl: "https://example.com/glassops/?from=home#top"
        }
      ];
      expect(cardForRoute(stored, "delivery").title).toBe("Full address");
      expect(cardForRoute(stored, "glassops").title).toBe("With a query");
      expect(cardForRoute(stored, "business-architecture")).toBeUndefined();
      expect(clientOf(CARDS[1])).toBe("Personal project ·\u00A0open source");
      expect(clientOf({ figureKey: "employer-hub" })).toBe(
        "Private client work"
      );
      expect(
        clientOf({
          clientLine: "Reference architecture · current client",
          figureKey: "employer-hub"
        }).replace(/\s/g, " ")
      ).toBe("Reference architecture · current client · private");
      expect(clientOf(undefined)).toBe("");
    });

    it("keeps the Case study eyebrow on the GlassOps page, which is in no pillar", async () => {
      window.history.pushState({}, "", "/portfolio/glassops");
      getHomeCaseStudies.mockResolvedValue([
        {
          title: "Shipping Salesforce changes through a gated pipeline",
          liveUrl: "/glassops"
        }
      ]);
      const element = mount({ eyebrow: "Case study", heading: "GlassOps" });
      await flush();
      expect(text(element.shadowRoot.querySelector(".case-eyebrow"))).toBe(
        "Case study"
      );
      expect(text(element.shadowRoot.querySelector("h1"))).toBe(
        "Shipping Salesforce changes through a gated pipeline"
      );
    });
  });

  describe("count up of the figures", () => {
    const originalObserver = window.IntersectionObserver;
    const originalFrame = window.requestAnimationFrame;
    let observers;
    let frames;

    beforeEach(() => {
      observers = [];
      frames = [];
      window.IntersectionObserver = jest.fn((callback) => {
        const observer = {
          callback,
          observe: jest.fn(),
          disconnect: jest.fn()
        };
        observers.push(observer);
        return observer;
      });
      window.requestAnimationFrame = jest.fn((fn) => {
        frames.push(fn);
        return frames.length;
      });
      window.cancelAnimationFrame = jest.fn();
      window.scrollY = 400;
    });

    afterEach(() => {
      window.IntersectionObserver = originalObserver;
      window.requestAnimationFrame = originalFrame;
      window.scrollY = 0;
    });

    it("counts a figure up over its real number, which stays in the markup", async () => {
      const element = mount({
        heading: "Page",
        stat1Value: "1,771",
        stat1Label: "tests",
        stat2Value: "Free",
        stat2Label: "license cost"
      });
      const list = element.shadowRoot.querySelector('[data-id="stats"]');
      expect(observers[0].observe).toHaveBeenCalledWith(list);
      expect(element.shadowRoot.querySelector(".count-live")).toBeNull();
      observers[0].callback([{ isIntersecting: true }]);
      frames.shift()(0);
      frames.shift()(300);
      await flush();
      const live = element.shadowRoot.querySelector(".count-live");
      expect(live.getAttribute("aria-hidden")).toBe("true");
      expect(Number(live.textContent.replace(/,/g, ""))).toBeLessThan(1771);
      const first = qa(element, ".stat-value")[0];
      expect(first.querySelector(".count-final").textContent).toBe("1,771");
      expect(first.querySelector(".count-final").className).toContain(
        "count-hidden"
      );
      // A figure with no number never counts and is never hidden.
      expect(qa(element, ".count-live")).toHaveLength(1);
      expect(text(qa(element, ".stat-value")[1])).toBe("Free");
      frames.shift()(2000);
      await flush();
      expect(element.shadowRoot.querySelector(".count-live")).toBeNull();
      expect(text(first)).toBe("1,771");
    });

    it("does not count under reduced motion", () => {
      const originalMatchMedia = window.matchMedia;
      window.matchMedia = jest.fn(() => ({ matches: true }));
      mount({ heading: "Page", stat1Value: "8", stat1Label: "steps" });
      expect(observers).toHaveLength(0);
      window.matchMedia = originalMatchMedia;
    });
  });

  it("draws nothing for a row with no content", () => {
    const element = mount({ heading: "GlassOps" });
    const root = element.shadowRoot;
    ["stats", "meta", "actions", "contents", "design-link"].forEach((id) =>
      expect(root.querySelector(`[data-id="${id}"]`)).toBeNull()
    );
  });

  it("draws the three figures the view gives, with no live source", () => {
    const element = mount({
      heading: "Page",
      stat1Value: "8",
      stat1Label: "steps",
      stat3Value: "0",
      stat3Label: "disagreements"
    });
    const stats = qa(element, '[data-id="stat"]').map(stat);
    expect(stats).toEqual(["8 steps", "0 disagreements"]);
  });

  it("draws the meta line, with and without a label", () => {
    const element = mount({
      heading: "Page",
      meta: "Status=In testing|I proposed this design to the client."
    });
    const items = qa(element, ".meta-item").map(text);
    expect(items).toEqual([
      "Status In testing",
      "I proposed this design to the client."
    ]);
  });

  describe("live figures", () => {
    it("fills the decision matrix figures at the starting weights", async () => {
      getMatrix.mockResolvedValue(MATRIX);
      const element = mount({
        heading: "Page",
        stat1Value: "Free",
        stat1Label: "license cost",
        statSource: "matrix"
      });
      await flush();
      const stats = qa(element, '[data-id="stat"]').map(stat);
      expect(stats).toEqual([
        "Free license cost",
        "74 of 80 Option A at my starting weights, 4 ahead of Option B",
        "3 options scored on 2 criteria"
      ]);
    });

    it("says a tie at the top and draws no figure for a missing read", () => {
      const tied = {
        ...MATRIX,
        scores: MATRIX.scores.map((s) => {
          if (s.optionName === "a" || s.optionName === "b") {
            return { ...s, score: 3 };
          }
          return s;
        })
      };
      expect(matrixFigures(tied)[2].label).toBe(
        "Option A and Option B tie at my starting weights"
      );
      expect(matrixFigures(undefined)).toEqual({});
      expect(
        startingTotals({ options: [], criteria: [], scores: [] })
      ).toBeNull();
    });

    it("fills the Delivery figures in the order the numbers panel counts them", async () => {
      getStats.mockResolvedValue({
        latestTestsPassed: 1001,
        latestJestPassed: 1916,
        deployRuns: 47
      });
      const element = mount({ heading: "Page", statSource: "delivery" });
      await flush();
      expect(qa(element, '[data-id="stat"]').map(stat)).toEqual([
        "1,001 Apex tests passed in the run after the last successful deploy",
        "1,916 Jest tests passed in the last successful deploy's run",
        "47 production deploys recorded in all, GlassOps and earlier"
      ]);
    });

    it("names the day the Apex run finished when the server sends it", () => {
      expect(
        deliveryFigures({
          latestTestsPassed: 1759,
          latestTestsAt: "2026-12-11T23:30:00.000Z"
        })[1].label
      ).toBe(
        "Apex tests passed in the run after the last successful deploy, Dec 11, 2026"
      );
      expect(testsDay("2026-01-05T00:00:00.000Z")).toBe("Jan 5, 2026");
      expect(testsDay(null)).toBe("");
      expect(testsDay("not a date")).toBe("");
    });

    it("draws no figure for a count that cannot be read", () => {
      expect(
        deliveryFigures({ latestTestsPassed: null, latestJestPassed: "x" })
      ).toEqual({});
      expect(deliveryFigures(undefined)).toEqual({});
    });

    it("fills the governed deploys and the drills, and keeps the view's third figure", async () => {
      getGovernanceEvidence.mockResolvedValue({
        governedTotal: 7,
        runs: [{ workflow: "deploy" }, { workflow: "drill" }]
      });
      const element = mount({
        heading: "GlassOps",
        stat3Value: "0",
        stat3Label: "disagreements in 23 shadow runs",
        statSource: "glassops"
      });
      await flush();
      expect(qa(element, '[data-id="stat"]').map(stat)).toEqual([
        "7 governed deploys through GlassOps since November 18, 2026, each with my approval",
        "1 drills denied on purpose, test changes made to fail, each a signed deny",
        "0 disagreements in 23 shadow runs"
      ]);
    });

    it("puts the production deploy count and the governed count in one sentence on both pages", async () => {
      getStats.mockResolvedValue({ deployRuns: 116 });
      getGovernanceEvidence.mockResolvedValue({ governedTotal: 48, runs: [] });
      const expected =
        "116 production deploys are recorded in all, and 48 of them went through GlassOps from November 18, 2026. The rest ran before GlassOps took over, apart from one run on December 11, 2026 that failed at the gate and got no permit, the signed file that says a change may ship.";
      expect(
        deployReconciliation({ deployRuns: 116 }, { governedTotal: 48 })
      ).toBe(expected);
      const delivery = mount({ heading: "Page", statSource: "delivery" });
      const glassops = mount({ heading: "GlassOps", statSource: "glassops" });
      await flush();
      await flush();
      [delivery, glassops].forEach((element) => {
        expect(
          text(element.shadowRoot.querySelector('[data-id="stats-note"]'))
        ).toBe(expected);
      });
    });

    it("leaves the sentence out unless both counts are read", () => {
      expect(deployReconciliation({ deployRuns: 116 }, {})).toBe("");
      expect(deployReconciliation({}, { governedTotal: 48 })).toBe("");
      expect(deployReconciliation(undefined, undefined)).toBe("");
    });

    it("draws no drills figure when the gate denied none", () => {
      expect(
        glassopsFigures({
          governedTotal: 3,
          runs: [{ workflow: "deploy" }]
        })[2]
      ).toBeUndefined();
      expect(glassopsFigures({ runs: [] })).toEqual({});
    });

    it("fills the object count from the data model", async () => {
      getSchemaGraph.mockResolvedValue({ nodes: new Array(9).fill({}) });
      const element = mount({
        heading: "Page",
        stat1Value: "8",
        stat1Label: "steps",
        statSource: "schema"
      });
      await flush();
      expect(getSchemaGraph).toHaveBeenCalledWith({ scope: "employerHub" });
      expect(qa(element, '[data-id="stat"]').map(stat)).toEqual([
        "8 steps",
        "9 objects in the data model, read from the org"
      ]);
      expect(schemaFigures({ nodes: [] })).toEqual({});
    });

    it("keeps the view's own figures and draws no zero when the read fails", async () => {
      getStats.mockRejectedValue(new Error("down"));
      const element = mount({ heading: "Page", statSource: "delivery" });
      await flush();
      expect(element.shadowRoot.querySelector('[data-id="stats"]')).toBeNull();
    });

    const never = () => new Promise(() => {});

    it.each([
      ["delivery", [1, 2, 3], true],
      ["glassops", [1, 2], true],
      ["matrix", [2, 3], false],
      ["schema", [2], false]
    ])(
      "holds a hidden place with words and no number for each figure %s is reading",
      (statSource, slots, hasNote) => {
        [getStats, getMatrix, getGovernanceEvidence, getSchemaGraph].forEach(
          (read) => read.mockImplementation(never)
        );
        const element = mount({ heading: "Page", statSource });
        const held = qa(element, '[data-id="stat-pending"]');
        expect(held).toHaveLength(slots.length);
        held.forEach((node) => {
          expect(node.getAttribute("aria-hidden")).toBe("true");
          expect(node.classList.contains("pending")).toBe(true);
          expect(text(node.querySelector(".stat-value"))).toBe("");
          expect(
            text(node.querySelector(".stat-label")).length
          ).toBeGreaterThan(10);
        });
        const note = element.shadowRoot.querySelector(
          '[data-id="stats-note-pending"]'
        );
        expect(Boolean(note)).toBe(hasNote);
      }
    );

    it("words each placeholder as its figure is worded, in slot order beside the view's own", async () => {
      let land;
      getGovernanceEvidence.mockReturnValue(
        new Promise((resolve) => {
          land = resolve;
        })
      );
      getStats.mockResolvedValue({ deployRuns: 116 });
      const element = mount({
        heading: "GlassOps",
        stat3Value: "0",
        stat3Label: "disagreements",
        statSource: "glassops"
      });
      await flush();
      const labels = () => qa(element, ".stat-label").map(text);
      const before = labels();
      expect(before[2]).toBe("disagreements");
      land({ governedTotal: 48, runs: [{ workflow: "drill" }] });
      await flush();
      expect(labels()).toEqual(before);
      expect(qa(element, '[data-id="stat"]')).toHaveLength(3);
      expect(qa(element, ".pending")).toHaveLength(0);
      expect(
        element.shadowRoot.querySelector('[data-id="stats-note"]')
      ).not.toBeNull();
    });

    it("lets go of every held place when the reads fail", async () => {
      getStats.mockRejectedValue(new Error("down"));
      getGovernanceEvidence.mockRejectedValue(new Error("down"));
      const element = mount({ heading: "Page", statSource: "delivery" });
      expect(qa(element, ".pending").length).toBeGreaterThan(0);
      await flush();
      expect(qa(element, ".pending")).toHaveLength(0);
    });

    it("hides a held place from sight and keeps its size", () => {
      const css = readFileSync(join(__dirname, "..", "caseHeader.css"), "utf8");
      expect(css).toMatch(/\.pending \{[^}]*visibility: hidden/);
    });
  });

  it("keeps the bullet points in the page and folds them behind one control", async () => {
    const element = mount({ heading: "Page", points: "One | Two" });
    const toggle = element.shadowRoot.querySelector(
      '[data-id="points-toggle"]'
    );
    const list = element.shadowRoot.querySelector('[data-id="points"]');
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(qa(element, ".case-points li")).toHaveLength(2);
    toggle.click();
    await Promise.resolve();
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(list.classList.contains("points-open")).toBe(true);
  });

  describe("action links", () => {
    it("draws https links in a new tab and site links in place", () => {
      const element = mount({
        heading: "GlassOps",
        actions:
          "View the code=https://example.com/code|Read the docs=https://example.com/docs|See every governed deploy=/governance|Bad=javascript:alert(1)"
      });
      const links = qa(element, '[data-id="action"]');
      expect(links.map((a) => a.getAttribute("href"))).toEqual([
        "https://example.com/code",
        "https://example.com/docs",
        "/portfolio/governance"
      ]);
      expect(links[0].getAttribute("target")).toBe("_blank");
      expect(links[0].getAttribute("rel")).toBe("noopener noreferrer");
      expect(links[2].getAttribute("target")).toBeNull();
      expect(text(links[0])).toBe("View the code, opens in a new tab");
      expect(links[0].classList.contains("action-primary")).toBe(true);
      expect(links[1].classList.contains("action-secondary")).toBe(true);
      expect(links[2].classList.contains("action-link")).toBe(true);
    });
  });

  describe("contents pills", () => {
    const CONTENTS = "Numbers=numbers|Roadmap=roadmap|Decisions=decisions";

    it("draws a button per pill, in order, inside a labelled nav", () => {
      const element = mount({ heading: "Page", contents: CONTENTS });
      const nav = element.shadowRoot.querySelector("nav");
      expect(nav.getAttribute("aria-label")).toBe("On this page");
      const pills = qa(element, '[data-id="contents-pill"]');
      expect(pills.map(text)).toEqual(["Numbers", "Roadmap", "Decisions"]);
      pills.forEach((pill) => expect(pill.tagName).toBe("BUTTON"));
    });

    it("asks for the section when a pill is pressed", () => {
      const element = mount({ heading: "Page", contents: CONTENTS });
      const heard = jest.fn();
      document.addEventListener(SECTION_JUMP_EVENT, heard);
      qa(element, '[data-id="contents-pill"]')[1].click();
      document.removeEventListener(SECTION_JUMP_EVENT, heard);
      expect(heard).toHaveBeenCalledTimes(1);
      expect(heard.mock.calls[0][0].detail).toEqual({ section: "roadmap" });
    });

    it("opens and closes the list from one control on a phone", () => {
      const element = mount({ heading: "Page", contents: CONTENTS });
      const toggle = element.shadowRoot.querySelector(
        '[data-id="contents-toggle"]'
      );
      const list = element.shadowRoot.querySelector(".contents");
      expect(toggle.getAttribute("aria-expanded")).toBe("false");
      expect(list.classList.contains("contents-open")).toBe(false);
      toggle.click();
      return Promise.resolve()
        .then(() => {
          expect(toggle.getAttribute("aria-expanded")).toBe("true");
          expect(text(toggle)).toBe("Hide contents");
          expect(list.classList.contains("contents-open")).toBe(true);
          qa(element, '[data-id="contents-pill"]')[0].click();
        })
        .then(() => {
          expect(toggle.getAttribute("aria-expanded")).toBe("false");
        });
    });

    it("closes the open phone list first and asks for the section only after that render", async () => {
      const element = mount({ heading: "Page", contents: CONTENTS });
      element.shadowRoot.querySelector('[data-id="contents-toggle"]').click();
      await Promise.resolve();
      const list = element.shadowRoot.querySelector(".contents");
      const heard = [];
      const listener = (event) =>
        heard.push({
          section: event.detail.section,
          listOpen: list.classList.contains("contents-open")
        });
      document.addEventListener(SECTION_JUMP_EVENT, listener);
      qa(element, '[data-id="contents-pill"]')[2].click();
      expect(heard).toEqual([]);
      await Promise.resolve();
      document.removeEventListener(SECTION_JUMP_EVENT, listener);
      expect(heard).toEqual([{ section: "decisions", listOpen: false }]);
    });

    it("closes the open list on Escape and puts focus back on its control", async () => {
      const element = mount({ heading: "Page", contents: CONTENTS });
      const toggle = element.shadowRoot.querySelector(
        '[data-id="contents-toggle"]'
      );
      toggle.click();
      await Promise.resolve();
      const pill = qa(element, '[data-id="contents-pill"]')[1];
      pill.focus();
      const event = new KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
        composed: true,
        cancelable: true
      });
      pill.dispatchEvent(event);
      await Promise.resolve();
      expect(toggle.getAttribute("aria-expanded")).toBe("false");
      expect(element.shadowRoot.activeElement).toBe(toggle);
      expect(event.defaultPrevented).toBe(true);
      expect(toggle.getAttribute("aria-controls")).toBe(
        element.shadowRoot.querySelector(".contents").id
      );
    });

    it("leaves Escape alone when the list is closed", async () => {
      const element = mount({ heading: "Page", contents: CONTENTS });
      const toggle = element.shadowRoot.querySelector(
        '[data-id="contents-toggle"]'
      );
      const outer = jest.fn();
      document.addEventListener("keydown", outer);
      toggle.focus();
      const event = new KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
        composed: true,
        cancelable: true
      });
      toggle.dispatchEvent(event);
      await Promise.resolve();
      document.removeEventListener("keydown", outer);
      expect(toggle.getAttribute("aria-expanded")).toBe("false");
      expect(event.defaultPrevented).toBe(false);
      expect(outer).toHaveBeenCalledTimes(1);
      expect(text(toggle)).toBe("On this page");
    });
  });
});

describe("toPairs", () => {
  it("splits at the first equals sign, so an address keeps its own", () => {
    expect(toPairs("Docs=/docs?doc=sas | Plain text |  | =x")).toEqual([
      { label: "Docs", value: "/docs?doc=sas" },
      { label: "", value: "Plain text" },
      { label: "", value: "x" }
    ]);
    expect(toPairs(undefined)).toEqual([]);
  });
});

describe("caseHeader.css", () => {
  const css = readFileSync(
    join(__dirname, "..", "caseHeader.css"),
    "utf8"
  ).replace(/\/\*[\s\S]*?\*\//g, "");

  it("uses tokens for colour and no literal colour", () => {
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(css).not.toMatch(/\brgba?\(/);
  });

  it("keeps every control at least 44 px tall and shows a focus ring", () => {
    expect(css.match(/min-height:\s*44px/g).length).toBeGreaterThanOrEqual(4);
    expect(css).toMatch(/\.toc-pill:focus-visible/);
    expect(css).toMatch(/\.toc-toggle:focus-visible/);
    // Its edge has to show on the dark page, or the control reads as bold text.
    expect(css).toMatch(
      /\.toc-toggle \{[^}]*border: 1px solid var\(--pf-muted\)/
    );
  });

  it("shows the toggle and hides the closed list only on a phone", () => {
    const phone = css.slice(css.indexOf("@media (max-width: 767.98px)"));
    expect(phone).toMatch(/\.points-toggle \{[^}]*display:\s*inline-flex/);
    expect(phone).toMatch(/\.contents \{[^}]*display:\s*none/);
    expect(css.slice(0, css.indexOf("@media"))).toMatch(
      /\.toc-toggle \{[^}]*display:\s*none/
    );
  });
});
