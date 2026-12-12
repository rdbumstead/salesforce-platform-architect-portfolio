/**
 * @description       : Guards the six cards of "How this site is built" with the real c/pillarData:
 *                      the Governance card (pillar F) draws its number and label the way every
 *                      other card does once its row carries them, no card text says "live", and
 *                      the stylesheet sets the six cards as two rows of three from 980px.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @Created           : 12/05/2026
 **/
import { createElement } from "@lwc/engine-dom";
import { readFileSync } from "fs";
import { join } from "path";
import SiteBuildSection from "c/siteBuildSection";
import getPillarCards from "@salesforce/apex/ProjectCardController.getPillarCards";

jest.mock(
  "@salesforce/community/basePath",
  () => ({ __esModule: true, default: "/portfolio" }),
  { virtual: true }
);

jest.mock(
  "@salesforce/apex/ProjectCardController.getPillarCards",
  () => {
    const { createApexTestWireAdapter } = require("@salesforce/sfdx-lwc-jest");
    return { default: createApexTestWireAdapter(jest.fn()) };
  },
  { virtual: true }
);

jest.mock(
  "@salesforce/apex/PortfolioStatsController.getStats",
  () => {
    const { createApexTestWireAdapter } = require("@salesforce/sfdx-lwc-jest");
    return { default: createApexTestWireAdapter(jest.fn()) };
  },
  { virtual: true }
);

const ROW_E = {
  pillar: "E",
  headlineMetric: "1350 Apex tests",
  headlineLabel: "passing at the last successful deploy"
};
const ROW_F = {
  pillar: "F",
  headlineMetric: "1200 governed deploys",
  headlineLabel: "each with its checks and approver"
};

function render() {
  const element = createElement("c-site-build-section", {
    is: SiteBuildSection
  });
  document.body.appendChild(element);
  return element;
}

function text(node) {
  return node.textContent.replace(/\s+/g, " ").trim();
}

function card(element, letter) {
  return Array.from(element.shadowRoot.querySelectorAll(".card")).find(
    (node) => {
      if (letter === "GlassOps") {
        return text(node.querySelector(".card-name")) === "GlassOps";
      }
      return text(node.querySelector(".letter") || node) === letter;
    }
  );
}

/** The parts of a card a reader sees, by class, so two cards can be compared. */
function shape(node) {
  return Array.from(node.querySelectorAll("[class]")).map(
    (child) => child.className
  );
}

describe("c-site-build-section with the real pillars", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    jest.clearAllMocks();
  });

  it("draws six pillar cards, then the GlassOps card and a link to /glassops", () => {
    const element = render();
    const letters = Array.from(
      element.shadowRoot.querySelectorAll(".card-title > .letter")
    ).map(text);
    expect(letters).toEqual(["A", "B", "C", "D", "E", "F"]);
    const glassops = card(element, "GlassOps");
    expect(glassops.querySelector(".letter")).toBeNull();
    expect(text(glassops.querySelector(".card-name"))).toBe("GlassOps");
    expect(
      glassops.querySelector('[data-id="pillar-link"]').getAttribute("href")
    ).toBe("/portfolio/glassops");
    expect(text(glassops.querySelector(".card-text"))).toContain(
      "an open source release pipeline for Salesforce"
    );
    expect(text(card(element, "F").querySelector(".card-name"))).toBe(
      "Governance"
    );
  });

  it("gives the GlassOps card a stat, laid out like the others", async () => {
    const element = render();
    getPillarCards.emit([ROW_E, ROW_F]);
    await Promise.resolve();
    const glassops = card(element, "GlassOps");
    expect(text(glassops.querySelector(".metric-number"))).toBe(
      "10 policy checks"
    );
    expect(text(glassops.querySelector(".metric-label"))).toBe(
      "feed every deploy permit, and nine of them can deny it"
    );
    expect(glassops.querySelector('[data-id="metric-spacer"]')).toBeNull();
    expect(shape(glassops).filter((name) => name !== "letter")).toEqual(
      shape(card(element, "E")).filter((name) => name !== "letter")
    );
  });

  it("names the count the cards show: six pillars and the GlassOps case study", () => {
    const element = render();
    expect(
      text(element.shadowRoot.querySelector('[data-id="intro"]'))
    ).toContain("Six pillars, A to F, and the GlassOps case study");
  });

  it("draws the Governance number and label like the other cards once its row has them", async () => {
    const element = render();
    expect(card(element, "F").querySelector('[data-id="pillar-stat"]')).toBe(
      null
    );
    getPillarCards.emit([ROW_E, ROW_F]);
    await Promise.resolve();

    const governance = card(element, "F");
    expect(text(governance.querySelector(".metric-number"))).toBe(
      "1,200 governed deploys"
    );
    expect(text(governance.querySelector(".metric-label"))).toBe(
      "each with its checks and approver"
    );
    expect(governance.querySelector('[data-id="metric-spacer"]')).toBeNull();
    expect(shape(governance)).toEqual(shape(card(element, "E")));
  });

  it("writes no card text or label with the word live", async () => {
    const element = render();
    getPillarCards.emit([ROW_E, ROW_F]);
    await Promise.resolve();
    element.shadowRoot.querySelectorAll(".card").forEach((node) => {
      expect(text(node)).not.toMatch(/\blive\b/i);
      node.querySelectorAll("[aria-label]").forEach((labelled) => {
        expect(labelled.getAttribute("aria-label")).not.toMatch(/\blive\b/i);
      });
    });
  });

  describe("the grid", () => {
    const css = readFileSync(
      join(__dirname, "..", "siteBuildSection.css"),
      "utf8"
    );

    it("sets three equal columns from 980px, so six cards make two rows of three", () => {
      expect(css).toMatch(
        /\.card:last-child:nth-child\(3n \+ 1\) \{\s*grid-column: 1 \/ -1;/
      );
      expect(css).toMatch(
        /@media \(min-width: 980px\) \{\s*\.cards \{\s*grid-template-columns: repeat\(3, minmax\(0, 1fr\)\);/
      );
    });

    it("has no five or six column step and no card that spans tracks from 980px", () => {
      expect(css).not.toMatch(/repeat\(5,/);
      expect(css).not.toMatch(/repeat\(6,/);
      expect(css).not.toMatch(/80em/);
      expect(css).not.toMatch(/grid-column: span [23]/);
    });

    it("keeps two columns from 640 to 979px", () => {
      expect(css).toMatch(
        /@media \(min-width: 40em\) and \(max-width: 979px\) \{\s*\.cards \{\s*grid-template-columns: repeat\(2, minmax\(0, 1fr\)\);/
      );
    });
  });
});
