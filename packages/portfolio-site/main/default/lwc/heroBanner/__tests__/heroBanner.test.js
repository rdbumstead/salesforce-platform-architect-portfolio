/**
 * @description       : Unit tests for heroBanner LWC: the static hero (photo, name, meta line),
 *                      the title line and value sentence from the ResumeController header wire, the
 *                      proof strip with its count from the timeline wire, the two buttons, the
 *                      tour link that starts the tour at its first stop, and the release panel.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @Created           : 12/19/2025
 **/
import { createElement } from "@lwc/engine-dom";
import HeroBanner, {
  PROOF_RELEASES,
  PROOF_YEARS,
  VALUE_FALLBACK,
  certificationProof
} from "c/heroBanner";
import getHeader from "@salesforce/apex/ResumeController.getHeader";
import getTimeline from "@salesforce/apex/ResumeController.getTimeline";
import { jumpTo } from "c/sectionJump";

jest.mock(
  "@salesforce/community/basePath",
  () => ({ __esModule: true, default: "/portfolio" }),
  { virtual: true }
);

jest.mock(
  "@salesforce/apex/ResumeController.getHeader",
  () => {
    const { createApexTestWireAdapter } = require("@salesforce/sfdx-lwc-jest");
    return { default: createApexTestWireAdapter(jest.fn()) };
  },
  { virtual: true }
);

jest.mock(
  "@salesforce/apex/ResumeController.getTimeline",
  () => {
    const { createApexTestWireAdapter } = require("@salesforce/sfdx-lwc-jest");
    return { default: createApexTestWireAdapter(jest.fn()) };
  },
  { virtual: true }
);

jest.mock("c/sectionJump", () => ({
  ...jest.requireActual("c/sectionJump"),
  jumpTo: jest.fn(() => true)
}));

const HEADER = {
  name: "Ryan Bumstead",
  careerObjective: "The long resume summary.",
  heroLine:
    "  Salesforce Platform Architect for higher education and nonprofits  ",
  valueSentence: "  I lead the work.  "
};

const flush = () => Promise.resolve();
const text = (node) => node.textContent.replace(/\s+/g, " ").trim();
const byId = (element, id) =>
  element.shadowRoot.querySelector(`[data-id="${id}"]`);

function render() {
  const element = createElement("c-hero-banner", { is: HeroBanner });
  document.body.appendChild(element);
  return element;
}

/** Clicks a link without letting the test page follow it, and says if the hero stopped it. */
function press(link) {
  let stopped;
  document.body.addEventListener(
    "click",
    (event) => {
      stopped = event.defaultPrevented;
      event.preventDefault();
    },
    { once: true }
  );
  link.click();
  return stopped;
}

describe("c-hero-banner", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    window.location.hash = "";
    window.sessionStorage.clear();
    jest.clearAllMocks();
  });

  it("renders the name as the h1, the meta line and the photo without waiting on Apex", () => {
    const element = render();
    expect(element.shadowRoot.querySelectorAll("h1")).toHaveLength(1);
    expect(text(element.shadowRoot.querySelector("h1"))).toBe("Ryan Bumstead");
    expect(text(byId(element, "hero-meta"))).toBe(
      "Senior Solution Consultant at TELUS Digital · Greater Toledo, Ohio"
    );
    const photo = element.shadowRoot.querySelector(".hero-photo");
    expect(photo.getAttribute("alt")).toBe("Ryan Bumstead");
    expect(photo.getAttribute("src")).toContain("Portfolio_Headshot");
  });

  it("shows the title line and the value sentence trimmed, and never the resume summary", async () => {
    const element = render();
    getHeader.emit(HEADER);
    await flush();
    expect(text(byId(element, "hero-line"))).toBe(HEADER.heroLine.trim());
    expect(text(byId(element, "hero-value"))).toBe("I lead the work.");
    expect(element.shadowRoot.textContent).not.toContain("resume summary");
  });

  it("shows no title line and the fallback sentence when blank, not text or failed", async () => {
    const element = render();
    const expectFallback = () => {
      expect(byId(element, "hero-line")).toBeNull();
      expect(text(byId(element, "hero-value"))).toBe(VALUE_FALLBACK);
    };
    expectFallback();
    getHeader.emit({ heroLine: " ", valueSentence: 4 });
    await flush();
    expectFallback();
    getHeader.error();
    await flush();
    expectFallback();
  });

  it("counts the active certifications in the proof strip, between the other two lines", async () => {
    const element = render();
    const lines = () =>
      Array.from(element.shadowRoot.querySelectorAll(".proof-item")).map(text);
    expect(lines()).toEqual([PROOF_YEARS, PROOF_RELEASES]);
    getTimeline.emit({
      certifications: Array.from({ length: 7 }, (_, i) => ({ name: `C${i}` }))
    });
    await flush();
    expect(lines()).toEqual([
      "Nearly a decade on Salesforce",
      "Seven active certifications",
      "Owned release management for four higher education engagements"
    ]);
  });

  it("words the count for one, none and more than ten", () => {
    const of = (length) =>
      certificationProof({
        certifications: Array.from({ length }, () => ({ name: "C" }))
      });
    expect(of(1)).toBe("One active certification");
    expect(of(0)).toBeNull();
    expect(of(12)).toBe("12 active certifications");
    expect(certificationProof({ certifications: [{ name: " " }] })).toBeNull();
    expect(certificationProof(undefined)).toBeNull();
  });

  it("has one primary button to the case studies and one secondary to the resume download", () => {
    const element = render();
    const buttons = Array.from(
      element.shadowRoot.querySelectorAll(".nc-button")
    );
    expect(
      buttons.map((link) => [text(link), link.getAttribute("href")])
    ).toEqual([
      ["See the case studies", "/portfolio/#case-studies"],
      ["Download resume", "/portfolio/resume#download"]
    ]);
    expect(
      buttons.map((link) => link.classList.contains("nc-button_secondary"))
    ).toEqual([false, true]);
  });

  it("follows the case studies address, and asks the section again when already there", () => {
    const link = byId(render(), "cases-link");
    expect(press(link)).toBe(false);
    expect(jumpTo).not.toHaveBeenCalled();
    window.location.hash = "case-studies";
    expect(press(link)).toBe(true);
    expect(jumpTo).toHaveBeenCalledWith("case-studies");
  });

  it("starts the tour and lets the link go to the first stop", () => {
    const link = byId(render(), "tour-link");
    expect(text(link)).toMatch(/^Have \d+ minutes\? Take the guided tour$/);
    expect(press(link)).toBe(false);
    expect(window.sessionStorage).toHaveLength(1);
  });

  it("still follows the tour link when storage is blocked", () => {
    const spy = jest
      .spyOn(Storage.prototype, "setItem")
      .mockImplementation(() => {
        throw new Error("blocked");
      });
    expect(press(byId(render(), "tour-link"))).toBe(false);
    spy.mockRestore();
  });

  it("holds the release panel and no source button or contents pills", () => {
    const { shadowRoot } = render();
    expect(shadowRoot.querySelector("c-release-panel")).not.toBeNull();
    expect(shadowRoot.querySelector("c-view-source")).toBeNull();
    expect(shadowRoot.querySelector("c-contents-pills")).toBeNull();
  });
});
