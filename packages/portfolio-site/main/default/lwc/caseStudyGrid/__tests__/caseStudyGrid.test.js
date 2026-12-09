/**
 * @description       : Unit tests for caseStudyGrid: the heading and intro, four featured cards and
 *                      the More work rows in order, my part text, the Context and Decision
 *                      lines inside one native details with the card title hidden in its summary,
 *                      each left out when blank, the thumbnail button only on a
 *                      featured card with a figure key and only from 720px, the picture dialog
 *                      (open, Close, Escape, backdrop, focus, scroll lock), no status pill, a card with no safe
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
      "Client work first, then the tools I built and run myself."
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

  it("draws a thumbnail only on a featured card with a figure key, from 720px", async () => {
    setWidth(true);
    const element = render();
    getHomeCaseStudies.emit(
      projects(5).map((row, i) => ({
        ...row,
        figureKey: i === 1 ? null : "site-org"
      }))
    );
    await flush();
    const slots = element.shadowRoot.querySelectorAll('[data-id="figure"]');
    expect(slots).toHaveLength(3);
    slots.forEach((slot) => {
      expect(slot.tagName).toBe("BUTTON");
      expect(slot.getAttribute("type")).toBe("button");
      expect(slot.classList.contains("card-figure")).toBe(true);
      expect(slot.dataset.figureKey).toBe("site-org");
      const figure = slot.querySelector("c-case-study-figure");
      expect(figure).not.toBeNull();
      expect(figure.figureKey).toBe("site-org");
      expect(figure.full).toBe(false);
    });
    const more = element.shadowRoot.querySelector('[data-tier="more"]');
    expect(more.querySelector('[data-id="figure"]')).toBeNull();
  });

  it("renders no thumbnail and no picture below 720px, and no dialog", async () => {
    setWidth(false);
    const element = render();
    getHomeCaseStudies.emit(
      projects(4).map((row) => ({ ...row, figureKey: "glassops" }))
    );
    await flush();
    expect(
      element.shadowRoot.querySelectorAll('[data-id="figure"]')
    ).toHaveLength(0);
    expect(element.shadowRoot.querySelector("c-case-study-figure")).toBeNull();
    expect(element.shadowRoot.querySelector("dialog")).toBeNull();
  });

  it("draws and removes the thumbnails as the window crosses 720px", async () => {
    setWidth(false);
    const element = render();
    getHomeCaseStudies.emit(
      projects(4).map((row) => ({ ...row, figureKey: "glassops" }))
    );
    await flush();
    expect(element.shadowRoot.querySelector("c-case-study-figure")).toBeNull();
    setWidth(true);
    await flush();
    expect(
      element.shadowRoot.querySelectorAll('[data-id="figure"]')
    ).toHaveLength(4);
    setWidth(false);
    await flush();
    expect(element.shadowRoot.querySelector("c-case-study-figure")).toBeNull();
  });

  it("names each thumbnail with the card title and puts it after the title in the reading order", async () => {
    setWidth(true);
    const element = render();
    getHomeCaseStudies.emit(CARDS);
    await flush();
    const first = cards(element)[0];
    const button = first.querySelector('[data-id="figure"]');
    expect(button.getAttribute("aria-label")).toBe(
      "Enlarge the picture: Choosing the right platform for a literacy nonprofit"
    );
    expect(button.getAttribute("aria-haspopup")).toBe("dialog");
    // The button names the picture, so the picture inside it adds no text of its own.
    expect(button.querySelector("c-case-study-figure").decorative).toBe(true);
    const title = first.querySelector(".card-title");
    expect(
      title.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    expect(first.querySelector("button, a, [tabindex]")).toBe(button);
    expect(
      first.querySelector(".card-head").firstElementChild.contains(title)
    ).toBe(true);
  });

  it("keeps the link to the case study last in the card text", async () => {
    setWidth(true);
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
        expect(card.querySelector(".card-text > .card-figure")).toBeNull();
      });
  });

  describe("the picture dialog", () => {
    async function openFirst(rows = CARDS) {
      setWidth(true);
      const element = render();
      getHomeCaseStudies.emit(rows);
      await flush();
      const thumb = cards(element)[0].querySelector('[data-id="figure"]');
      thumb.focus();
      thumb.click();
      await flush();
      return { element, thumb };
    }
    const dialogOf = (element) => element.shadowRoot.querySelector("dialog");

    const proto = window.HTMLDialogElement.prototype;
    let original;

    beforeEach(() => {
      original = { showModal: proto.showModal, close: proto.close };
      proto.showModal = jest.fn(function showModal() {
        this.setAttribute("open", "");
      });
      proto.close = jest.fn(function close() {
        this.removeAttribute("open");
      });
    });

    afterEach(() => {
      proto.showModal = original.showModal;
      proto.close = original.close;
      document.body.style.overflow = "";
    });

    it("is not in the page until a thumbnail is pressed, so the large picture is not fetched", async () => {
      setWidth(true);
      const element = render();
      getHomeCaseStudies.emit(CARDS);
      await flush();
      expect(dialogOf(element)).toBeNull();
      expect(
        element.shadowRoot.querySelectorAll("c-case-study-figure")
      ).toHaveLength(1);
      expect(
        Array.from(
          element.shadowRoot.querySelectorAll("c-case-study-figure")
        ).some((figure) => figure.full)
      ).toBe(false);
    });

    it("opens a modal with the large picture, the card title as its caption and a Close button", async () => {
      const { element } = await openFirst();
      const dialog = dialogOf(element);
      expect(dialog).not.toBeNull();
      expect(proto.showModal).toHaveBeenCalledTimes(1);
      expect(dialog.getAttribute("aria-modal")).toBe("true");
      const caption = dialog.querySelector('[data-id="caption"]');
      expect(text(caption)).toBe(
        "Choosing the right platform for a literacy nonprofit"
      );
      expect(dialog.getAttribute("aria-labelledby")).toBe(
        caption.getAttribute("id")
      );
      const figure = dialog.querySelector("c-case-study-figure");
      expect(figure.figureKey).toBe("literacy-platform");
      expect(figure.full).toBe(true);
      expect(text(dialog.querySelector('[data-id="figure-close"]'))).toBe(
        "Close"
      );
    });

    it("moves focus to Close on open and back to the thumbnail on Close", async () => {
      const { element, thumb } = await openFirst();
      const root = element.shadowRoot;
      expect(root.activeElement).toBe(
        root.querySelector('[data-id="figure-close"]')
      );
      root.querySelector('[data-id="figure-close"]').click();
      await flush();
      expect(dialogOf(element)).toBeNull();
      expect(root.activeElement).toBe(
        root.querySelector(
          `[data-id="figure"][data-key="${thumb.dataset.key}"]`
        )
      );
    });

    it("closes on Escape and returns focus to the thumbnail", async () => {
      const { element } = await openFirst();
      dialogOf(element).dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Escape",
          bubbles: true,
          composed: true
        })
      );
      await flush();
      expect(dialogOf(element)).toBeNull();
      expect(element.shadowRoot.activeElement.dataset.id).toBe("figure");
    });

    it("closes on the browser's own cancel event, which Escape fires on a modal", async () => {
      const { element } = await openFirst();
      const cancel = new CustomEvent("cancel", { cancelable: true });
      dialogOf(element).dispatchEvent(cancel);
      await flush();
      expect(cancel.defaultPrevented).toBe(true);
      expect(dialogOf(element)).toBeNull();
      expect(element.shadowRoot.activeElement.dataset.id).toBe("figure");
    });

    it("closes on a click on the backdrop and stays open on a click on the picture", async () => {
      const { element } = await openFirst();
      dialogOf(element).querySelector("c-case-study-figure").click();
      await flush();
      expect(dialogOf(element)).not.toBeNull();
      dialogOf(element).click();
      await flush();
      expect(dialogOf(element)).toBeNull();
    });

    it("keeps Tab on the Close button", async () => {
      const { element } = await openFirst();
      const tab = new KeyboardEvent("keydown", {
        key: "Tab",
        bubbles: true,
        cancelable: true,
        composed: true
      });
      dialogOf(element)
        .querySelector('[data-id="figure-close"]')
        .dispatchEvent(tab);
      expect(tab.defaultPrevented).toBe(true);
      expect(element.shadowRoot.activeElement.dataset.id).toBe("figure-close");
    });

    it("locks the page scroll while open and restores it on close", async () => {
      document.body.style.overflow = "auto";
      const { element } = await openFirst();
      expect(document.body.style.overflow).toBe("hidden");
      element.shadowRoot.querySelector('[data-id="figure-close"]').click();
      await flush();
      expect(document.body.style.overflow).toBe("auto");
    });

    it("restores the page scroll when the section is removed while open", async () => {
      const { element } = await openFirst();
      expect(document.body.style.overflow).toBe("hidden");
      document.body.removeChild(element);
      expect(document.body.style.overflow).toBe("");
    });

    it("opens the card that was pressed, not the first", async () => {
      setWidth(true);
      const element = render();
      getHomeCaseStudies.emit(
        projects(4).map((row, i) => ({
          ...row,
          figureKey: i === 2 ? "employer-hub" : "glassops"
        }))
      );
      await flush();
      cards(element)[2].querySelector('[data-id="figure"]').click();
      await flush();
      const dialog = dialogOf(element);
      expect(text(dialog.querySelector('[data-id="caption"]'))).toBe(
        "Project 3"
      );
      expect(dialog.querySelector("c-case-study-figure").figureKey).toBe(
        "employer-hub"
      );
    });

    it("closes when the window narrows below 720px, without moving focus", async () => {
      const { element } = await openFirst();
      setWidth(false);
      await flush();
      expect(dialogOf(element)).toBeNull();
      expect(document.body.style.overflow).toBe("");
    });

    it("fades in only with motion allowed and uses site tokens only", () => {
      const css = require("fs").readFileSync(
        require("path").join(__dirname, "..", "caseStudyGrid.css"),
        "utf8"
      );
      expect(css).toMatch(
        /@media \(prefers-reduced-motion: no-preference\)\s*\{\s*\.dialog\[open\]\s*\{[^}]*animation/
      );
      const dialogCss = css.slice(css.indexOf(".dialog {"));
      expect(dialogCss).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    });
  });

  it("shows the number, title, My part and link on a More work row, with no Context, Decision or picture", async () => {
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
      /source-keys="ProjectCardController_HomeCaseStudies"/
    );
    expect(marker[1]).not.toMatch(/objects=/);
    expect(marker[1]).not.toMatch(/hide-counts/);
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
        liveUrl: "/glassops",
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
        liveUrl: "/glassops",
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
