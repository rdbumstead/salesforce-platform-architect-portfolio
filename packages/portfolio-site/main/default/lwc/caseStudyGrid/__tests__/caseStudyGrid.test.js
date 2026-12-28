/**
 * @description       : Unit tests for caseStudyGrid: the heading and intro, four featured cards and
 *                      the More work rows in order, my part text, the Context and Decision
 *                      lines inside one native details with the card title hidden in its summary,
 *                      each left out when blank, the pillar line on each featured card, no
 *                      thumbnail and no picture dialog, no status pill, a card with no safe
 *                      link hidden, at most eight cards, the case_study_link_followed event
 *                      with position, total and tier, the case_studies_seen event once, nothing
 *                      at all on an empty or failed read, and the case-studies anchor with its
 *                      scroll and focus.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @Created           : 10/26/2026
 **/
import { jumpTo } from "c/sectionJump";
import { createElement } from "@lwc/engine-dom";
import CaseStudyGrid, {
  isShownCase,
  groupLeadingNumber,
  pillarOf,
  pillarLineOf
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
    headlineLabel: "software licence cost for 10 staff users",
    challenge: "  A small staff needed one system.  ",
    solution: "Chose donated licences.",
    businessValue: "Ten staff users on donated licences.",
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

// A fake matchMedia whose "(min-width: 720px)" answer and listeners the test controls.
let wide = true;
let mediaListeners = [];
function setWidth(isWide) {
  wide = isWide;
  window.matchMedia = jest.fn(() => ({
    get matches() {
      return wide;
    },
    addEventListener: (type, fn) => mediaListeners.push(fn),
    removeEventListener: (type, fn) => {
      mediaListeners = mediaListeners.filter((l) => l !== fn);
    }
  }));
  mediaListeners.forEach((fn) => fn());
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
    mediaListeners = [];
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

  it("shows the heading and intro once, then the cards in the order sent", async () => {
    const element = render();
    getHomeCaseStudies.emit(CARDS);
    await flush();
    const root = element.shadowRoot;
    expect(text(root.querySelector("h2"))).toBe("Case studies");
    expect(text(root.querySelector(".section-intro"))).toBe(
      "Client work first, then this site and its features."
    );
    expect(
      cards(element).map((card) => text(card.querySelector("h3, h4")))
    ).toEqual([
      "Choosing the right platform for a literacy nonprofit",
      "An employer hub for an education provider",
      "Building this site as a production org"
    ]);
  });

  it("closes with the note that client data stays private and offers a call", async () => {
    const element = render();
    getHomeCaseStudies.emit(CARDS);
    await flush();
    expect(
      text(element.shadowRoot.querySelector('[data-id="confidential"]'))
    ).toBe(
      "Client names and data stay private, so the pictures show the design only. I'm glad to walk through any of it on a call."
    );
  });

  it("shows at most eight cards, four featured and the rest as More work rows, and drops a row with no title", async () => {
    const element = render();
    getHomeCaseStudies.emit([{ key: "x", title: "  " }, ...projects(10)]);
    await flush();
    expect(cards(element)).toHaveLength(8);
    const root = element.shadowRoot;
    expect(root.querySelectorAll('[data-tier="featured"]')).toHaveLength(4);
    expect(root.querySelectorAll('[data-tier="more"]')).toHaveLength(4);
    expect(text(root.querySelector('[data-id="more-heading"]'))).toBe(
      "More work"
    );
    expect(text(cards(element)[0].querySelector("h3"))).toBe("Project 1");
    expect(text(cards(element)[7].querySelector("h4"))).toBe("Project 8");
  });

  it("splits 3, 4, 5 and 8 projects into the right tiers", async () => {
    const element = render();
    for (const [count, featured, more] of [
      [3, 3, 0],
      [4, 4, 0],
      [5, 4, 1],
      [8, 4, 4]
    ]) {
      getHomeCaseStudies.emit(projects(count));
      await flush();
      const root = element.shadowRoot;
      expect(root.querySelectorAll('[data-tier="featured"]')).toHaveLength(
        featured
      );
      expect(root.querySelectorAll('[data-tier="more"]')).toHaveLength(more);
      expect(root.querySelector('[data-id="more-heading"]') !== null).toBe(
        more > 0
      );
    }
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

  it("names the project first: title, then client line, then the number, then my part", async () => {
    const element = render();
    getHomeCaseStudies.emit(CARDS);
    await flush();
    const [first] = cards(element);
    const order = [
      ".card-title",
      '[data-id="client"]',
      '[data-id="metric"]',
      '[data-id="my-part"]'
    ].map((selector) => first.querySelector(selector));
    order.forEach((node) => expect(node).not.toBeNull());
    for (let i = 1; i < order.length; i++) {
      expect(
        order[i - 1].compareDocumentPosition(order[i]) &
          Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy();
    }
  });

  it("shows the number with its label and nothing before it, the number only with its label, and the number only with its label, and the client line only when set", async () => {
    const element = render();
    getHomeCaseStudies.emit(CARDS);
    await flush();
    const [first, second, third] = cards(element);
    expect(text(first.querySelector('[data-id="metric"]'))).toBe(
      "$0 software licence cost for 10 staff users"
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

  it("joins the label to the number with a no-break space, so a long number never stands alone on its line", async () => {
    const element = render();
    getHomeCaseStudies.emit(CARDS);
    await flush();
    const [first] = cards(element);
    const label = first.querySelector(".metric-label").textContent;
    expect(label).toBe(
      `${String.fromCharCode(160)}software licence cost for 10 staff users`
    );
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

  it("shows my part with no label, Context and Decision with theirs inside one details, trimmed, and leaves a blank line out", async () => {
    const element = render();
    getHomeCaseStudies.emit(CARDS);
    await flush();
    const [first, second] = cards(element);
    expect(text(first.querySelector('[data-id="my-part"]'))).toBe(
      "Test my part"
    );
    expect(text(first.querySelector('[data-id="context"]'))).toBe(
      "Context Test context"
    );
    expect(text(first.querySelector('[data-id="decision"]'))).toBe(
      "Decision Test decision"
    );
    ["my-part", "context", "decision", "card-details"].forEach((id) => {
      expect(second.querySelector(`[data-id="${id}"]`)).toBeNull();
    });
    expect(text(second)).not.toMatch(/null|undefined|My part|Context/);
    expect(text(first)).not.toMatch(/My part|Outcome/);
  });

  it("puts Context and Decision in one native details per card, closed, with the card title in its summary", async () => {
    const element = render();
    getHomeCaseStudies.emit(CARDS);
    await flush();
    const [first] = cards(element);
    const details = first.querySelectorAll("details");
    expect(details).toHaveLength(1);
    expect(details[0].open).toBe(false);
    const summary = details[0].querySelector("summary");
    expect(summary.querySelector(".detail-summary-text").textContent).toBe(
      "Context and decision"
    );
    const hidden = summary.querySelector(".visually-hidden");
    expect(hidden.textContent.trim()).toBe(`for ${CARDS[0].title.trim()}`);
    expect(details[0].querySelector('[data-id="context"]')).not.toBeNull();
    expect(details[0].querySelector('[data-id="decision"]')).not.toBeNull();
    // The control and the link are separate rows: the link is not inside the details.
    expect(details[0].querySelector('[data-id="card-button"]')).toBeNull();
  });

  it("gives a card with only a decision line a details with only that line", async () => {
    const element = render();
    getHomeCaseStudies.emit([{ ...CARDS[0], contextLine: null }]);
    await flush();
    const [first] = cards(element);
    expect(first.querySelectorAll("details")).toHaveLength(1);
    expect(first.querySelector('[data-id="context"]')).toBeNull();
    expect(first.querySelector('[data-id="decision"]')).not.toBeNull();
  });

  it("has no thumbnail, no picture and no dialog at any width, so the real picture lives on the case page", async () => {
    setWidth(true);
    const element = render();
    getHomeCaseStudies.emit(
      projects(4).map((row) => ({ ...row, figureKey: "glassops" }))
    );
    await flush();
    const root = element.shadowRoot;
    expect(root.querySelector('[data-id="figure"]')).toBeNull();
    expect(root.querySelector(".card-figure")).toBeNull();
    expect(root.querySelector("c-case-study-figure")).toBeNull();
    expect(root.querySelector("dialog")).toBeNull();
    expect(root.querySelector("button")).toBeNull();
  });

  describe("the pillar line", () => {
    const line = (element, index = 0) =>
      text(cards(element)[index].querySelector('[data-id="pillar-line"]'));

    it("names the pillar, its page and whose work it is, from c/pillarData", async () => {
      const element = render();
      getHomeCaseStudies.emit([
        { ...CARDS[0], liveUrl: "/nonprofit-solutions" },
        { ...CARDS[1], clientLine: "Education provider · design demo" },
        CARDS[2]
      ]);
      await flush();
      expect(line(element, 0)).toBe("Solution Architecture · client work");
      expect(line(element, 1)).toBe("Business Architecture · client work");
      expect(line(element, 2)).toBe("Delivery · built and run myself");
    });

    it("leaves out a page the home page tells as a product", async () => {
      const element = render();
      getHomeCaseStudies.emit([
        CARDS[0],
        {
          key: "g",
          title: "Shipping Salesforce changes through a gated pipeline",
          liveUrl: "/glassops",
          figureKey: "glassops"
        }
      ]);
      await flush();
      expect(cards(element)).toHaveLength(1);
    });

    it("gives a card with no pillar no Pillar prefix", async () => {
      const element = render();
      getHomeCaseStudies.emit([
        { key: "x", title: "Something else", liveUrl: "/somewhere-else" },
        {
          key: "y",
          title: "A tool",
          clientLine: "Personal project",
          liveUrl: "https://example.com/tool"
        }
      ]);
      await flush();
      expect(
        cards(element)[0].querySelector('[data-id="pillar-line"]')
      ).toBeNull();
      expect(line(element, 1)).toBe("built and run myself");
      expect(text(element.shadowRoot)).not.toMatch(/Pillar/);
    });

    it("says nothing about whose work it was when the client line is blank", async () => {
      const element = render();
      getHomeCaseStudies.emit([
        { key: "x", title: "A letter tool", liveUrl: "/ai-lab" },
        { ...CARDS[1], clientLine: "  " },
        { ...CARDS[0], clientLine: null }
      ]);
      await flush();
      expect(line(element, 0)).toBe("AI Lab");
      expect(line(element, 1)).toBe("Business Architecture");
      // Its picture marks it as private client work, so the claim has a source.
      expect(line(element, 2)).toBe("Solution Architecture · client work");
      expect(text(cards(element)[0])).not.toMatch(/client work|myself/);
    });

    it("reads a pillar sub page and a full address as that pillar", () => {
      expect(pillarOf("/api-lab/reference").letter).toBe("C");
      expect(
        pillarOf("https://ryanbumstead.com/delivery/?x=1#top").letter
      ).toBe("E");
      expect(pillarOf("/glassops")).toBeUndefined();
      expect(pillarOf(null)).toBeUndefined();
      expect(
        pillarLineOf({
          liveUrl: "/ai-lab",
          clientLine: "Personal project · AI lab"
        })
      ).toBe("AI Lab · built and run myself");
    });

    it("leaves the line off a More work row, and keeps the title then the client line below it", async () => {
      const element = render();
      getHomeCaseStudies.emit(projects(5));
      await flush();
      const more = element.shadowRoot.querySelector('[data-tier="more"]');
      expect(more.querySelector('[data-id="pillar-line"]')).toBeNull();
      getHomeCaseStudies.emit(CARDS);
      await flush();
      const head = cards(element)[0].querySelector(".card-head");
      expect(
        Array.from(head.children).map((el) => el.dataset.id || el.className)
      ).toEqual(["pillar-line", "card-title", "client"]);
    });
  });

  it("keeps the link to the case study last in the card text", async () => {
    const element = render();
    getHomeCaseStudies.emit(
      projects(4).map((row) => ({ ...row, figureKey: "glassops" }))
    );
    await flush();
    element.shadowRoot
      .querySelectorAll('[data-tier="featured"]')
      .forEach((card) => {
        const kids = Array.from(card.querySelector(".card-text").children);
        expect(kids[0].classList.contains("card-head")).toBe(true);
        expect(kids[kids.length - 1].classList.contains("card-action")).toBe(
          true
        );
      });
  });

  it("names the project first on a More work row too: title, client line, number, my part, link", async () => {
    const element = render();
    getHomeCaseStudies.emit(
      projects(6).map((row, index) => ({
        ...row,
        clientLine: index === 4 ? "Interview case study \u00B7 hired" : null,
        headlineMetric: "17 decision records",
        headlineLabel: "that explain each choice",
        myPart: "Test my part"
      }))
    );
    await flush();
    const rows = element.shadowRoot.querySelectorAll('[data-tier="more"]');
    const order = (row) =>
      Array.from(row.querySelector(".row-body").children).map(
        (el) => el.dataset.id || el.className
      );
    expect(order(rows[0])).toEqual([
      "row-title",
      "client",
      "metric",
      "my-part",
      "card-action"
    ]);
    expect(rows[0].querySelector('[data-id="client"]').textContent).toBe(
      "Interview case study \u00B7\u00A0hired"
    );
    // A row with no client line leaves it out.
    expect(order(rows[1])).toEqual([
      "row-title",
      "metric",
      "my-part",
      "card-action"
    ]);
  });

  it("shows the title, number, My part and link on a More work row, with no Context, Decision or picture", async () => {
    const element = render();
    getHomeCaseStudies.emit(
      projects(5).map((row) => ({
        ...row,
        headlineMetric: "4 providers",
        headlineLabel: "in the chain",
        myPart: "Test my part",
        contextLine: "Test context",
        decisionLine: "Test decision",
        figureKey: "glassops"
      }))
    );
    await flush();
    const row = element.shadowRoot.querySelector('[data-tier="more"]');
    expect(text(row.querySelector('[data-id="metric"]'))).toBe(
      "4 providers in the chain"
    );
    expect(text(row.querySelector("h4"))).toBe("Project 5");
    expect(text(row.querySelector('[data-id="my-part"]'))).toBe("Test my part");
    expect(row.querySelector('[data-id="context"]')).toBeNull();
    expect(row.querySelector('[data-id="decision"]')).toBeNull();
    expect(row.querySelector('[data-id="figure"]')).toBeNull();
    expect(row.querySelectorAll("a")).toHaveLength(1);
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
    expect(text(link)).toBe("Read the case study →");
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

  it("sends the more tier for a row after the fourth", async () => {
    const element = render();
    getHomeCaseStudies.emit(projects(6));
    await flush();
    const link = cards(element)[4].querySelector('[data-id="card-button"]');
    link.addEventListener("click", (event) => event.preventDefault());
    link.click();
    expect(trackEvent).toHaveBeenCalledWith("case_study_link_followed", {
      name: "Project 5",
      position: 5,
      total: 6,
      tier: "more"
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
    // The first watches the section for case_studies_seen, the second the cards for the count up.
    expect(observers).toHaveLength(2);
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

  describe("count up", () => {
    const originalFrame = window.requestAnimationFrame;
    let frames;

    beforeEach(() => {
      frames = [];
      window.requestAnimationFrame = jest.fn((fn) => {
        frames.push(fn);
        return frames.length;
      });
      window.cancelAnimationFrame = jest.fn();
      window.scrollY = 300;
    });

    afterEach(() => {
      window.requestAnimationFrame = originalFrame;
      window.scrollY = 0;
    });

    function metrics(element) {
      return Array.from(
        element.shadowRoot.querySelectorAll('[data-id="metric"]')
      );
    }

    it("keeps the real number in the markup and counts a copy hidden from assistive technology", async () => {
      const element = render();
      getHomeCaseStudies.emit(CARDS);
      await flush();
      const counter = observers[1];
      expect(counter.observe).toHaveBeenCalledWith(
        element.shadowRoot.querySelector('[data-id="cards"]')
      );
      expect(element.shadowRoot.querySelector(".count-live")).toBeNull();
      counter.callback([{ isIntersecting: true }]);
      frames.shift()(1000);
      frames.shift()(1450);
      await flush();
      // The second card has no label, so it shows no number.
      const [zero, tests] = metrics(element);
      // "$0" has nothing to count, so it never hides.
      expect(zero.querySelector(".count-live")).toBeNull();
      expect(zero.querySelector(".count-final").className).not.toContain(
        "count-hidden"
      );
      const live = tests.querySelector(".count-live");
      expect(live.getAttribute("aria-hidden")).toBe("true");
      expect(live.textContent).toMatch(/^\d[\d,]* Apex tests$/);
      expect(tests.querySelector(".count-final").textContent).toBe(
        "1,000 Apex tests"
      );
      expect(tests.querySelector(".count-final").className).toContain(
        "count-hidden"
      );
      frames.shift()(5000);
      await flush();
      expect(element.shadowRoot.querySelector(".count-live")).toBeNull();
      expect(tests.querySelector(".count-final").className).toBe("count-final");
    });

    it("leaves the numbers as they are when the cards are on screen before any scroll", async () => {
      window.scrollY = 0;
      const element = render();
      getHomeCaseStudies.emit(CARDS);
      await flush();
      observers[1].callback([{ isIntersecting: true }]);
      await flush();
      expect(frames).toHaveLength(0);
      expect(element.shadowRoot.querySelector(".count-live")).toBeNull();
    });

    it("does not count when the system asks for reduced motion", async () => {
      setWidth(true);
      render();
      getHomeCaseStudies.emit(CARDS);
      await flush();
      // The fake matchMedia answers true to every query, reduced motion included.
      expect(observers).toHaveLength(1);
    });
  });

  it("does not watch an empty read", async () => {
    render();
    getHomeCaseStudies.emit([]);
    await flush();
    expect(window.IntersectionObserver).not.toHaveBeenCalled();
  });
});

describe("c-case-study-grid live data marker", () => {
  it("places the live data marker with the sources the section reads", () => {
    const { readFileSync } = require("fs");
    const { join } = require("path");
    const html = readFileSync(
      join(__dirname, "..", "caseStudyGrid.html"),
      "utf8"
    );
    const marker = html.match(/<c-data-source\s([^>]*)>\s*<\/c-data-source>/);
    expect(marker).not.toBeNull();
    expect(marker[1]).toMatch(
      /source-keys="ProjectCardController_HomeCaseStudies"\s+hide-counts/
    );
    expect(marker[1]).not.toMatch(/objects=/);
  });
});

describe("c-case-study-grid view source", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
  });

  it("renders one View source control with the caseStudyGrid key in the tools row, before the chip", async () => {
    const element = render();
    getHomeCaseStudies.emit(CARDS);
    await flush();
    const row = element.shadowRoot.querySelector(".tools");
    const controls = row.querySelectorAll("c-view-source");
    expect(controls).toHaveLength(1);
    expect(controls[0].sourceKey).toBe("caseStudyGrid");
    expect(
      controls[0].compareDocumentPosition(row.querySelector("c-data-source")) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
  });

  it("puts the tools row after the projects in the page order, for a phone", async () => {
    const element = render();
    getHomeCaseStudies.emit(CARDS);
    await flush();
    const css = require("fs").readFileSync(
      require("path").join(__dirname, "..", "caseStudyGrid.css"),
      "utf8"
    );
    expect(css).toMatch(/\.tools\s*\{[^}]*order:\s*99/);
    expect(element.shadowRoot.querySelector(".tools")).not.toBeNull();
  });

  it("keeps the card toggle and link 44px tall on a touch screen", () => {
    const css = require("fs").readFileSync(
      require("path").join(__dirname, "..", "caseStudyGrid.css"),
      "utf8"
    );
    const block = css.match(/@media \(pointer: coarse\)\s*\{([\s\S]*?\})\s*\}/);
    expect(block).not.toBeNull();
    expect(block[1]).toMatch(/\.detail-summary/);
    expect(block[1]).toMatch(/\.card-link/);
    expect(block[1]).toMatch(
      /min-height:\s*var\(--pf-control-height,\s*44px\)/
    );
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

describe("c-case-study-grid art strip", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    jest.clearAllMocks();
  });

  it("draws a strip hidden from assistive technology on each featured card with a drawing", async () => {
    const element = render();
    getHomeCaseStudies.emit([
      CARDS[0],
      { ...CARDS[1], figureKey: "employer-hub" },
      { ...CARDS[2], figureKey: "site-org" },
      {
        key: "g",
        title: "Pipeline",
        liveUrl: "/pipeline",
        figureKey: "glassops"
      },
      {
        key: "n",
        title: "No drawing",
        liveUrl: "/delivery",
        figureKey: "other"
      }
    ]);
    await flush();
    const strips = cards(element).map((card) =>
      card.querySelector('[data-id="card-art"]')
    );
    expect(strips.slice(0, 4).every(Boolean)).toBe(true);
    // The fifth row is in More work, which has no strip.
    expect(strips[4]).toBeNull();
    strips.slice(0, 4).forEach((strip) => {
      expect(strip.getAttribute("aria-hidden")).toBe("true");
      expect(strip.querySelector("svg").getAttribute("viewBox")).toBe(
        "0 0 340 120"
      );
    });
  });

  it("draws the literacy matrix from its real scores and each drawing's own labels", async () => {
    const element = render();
    getHomeCaseStudies.emit([
      CARDS[0],
      { ...CARDS[1], figureKey: "employer-hub" },
      { ...CARDS[2], figureKey: "site-org" },
      {
        key: "g",
        title: "Pipeline",
        liveUrl: "/pipeline",
        figureKey: "glassops"
      }
    ]);
    await flush();
    const [matrix, flow, org, pipe] = cards(element).map((card) =>
      card.querySelector('[data-id="card-art"]')
    );
    const words = (strip) =>
      Array.from(strip.querySelectorAll("text")).map((node) => text(node));
    expect(words(matrix)).toEqual(
      expect.arrayContaining(["NPSP", "Licence cost", "Upkeep"])
    );
    expect(matrix.querySelectorAll("rect.art-cell")).toHaveLength(15);
    // A 5 tints its cell at half strength, so the digit on it keeps 4.5:1 in light and dark.
    expect(
      matrix.querySelector("rect.art-cell").getAttribute("fill-opacity")
    ).toBe("0.50");
    expect(words(flow)).toEqual(
      expect.arrayContaining(["Web form", "Case", "Opportunity", "Contract"])
    );
    expect(words(org)).toEqual(
      expect.arrayContaining(["Salesforce org", "GitHub build", "Cloudflare"])
    );
    expect(words(pipe)).toEqual([
      "Plan",
      "Validate",
      "Gate",
      "Deploy",
      "Verify",
      "Report"
    ]);
  });

  it("puts the strip first in the card, above the pillar line and the title", async () => {
    const element = render();
    getHomeCaseStudies.emit(CARDS);
    await flush();
    const first = cards(element)[0];
    const kids = Array.from(first.children);
    expect(kids[0].dataset.id).toBe("card-art");
    expect(kids[1].tagName).toBe("ARTICLE");
    expect(
      first
        .querySelector('[data-id="card-art"]')
        .compareDocumentPosition(
          first.querySelector('[data-id="pillar-line"]')
        ) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
  });

  it("draws no strip for a featured card with no figure key or an unknown one", async () => {
    const element = render();
    getHomeCaseStudies.emit([
      { key: "x", title: "No key", liveUrl: "/delivery" },
      { key: "y", title: "Unknown", liveUrl: "/delivery", figureKey: "nope" }
    ]);
    await flush();
    expect(
      element.shadowRoot.querySelectorAll('[data-id="card-art"]')
    ).toHaveLength(0);
  });
});
