/**
 * @description       : Unit tests for heroBanner LWC: the static hero (photo, name, meta line),
 *                      the title line and the outcome sentence from the ResumeController
 *                      header wire, the proof facts under the headline (counts, two buttons,
 *                      the sentence), no chips, the profile links, the tour link that starts
 *                      the tour at its first stop, the art as the right column, the "What
 *                      people say" pill only while that section shows, and that the pillars,
 *                      Start here, the tour list and a case studies button are not in the hero.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @Created           : 12/19/2025
 **/
import { createElement } from "@lwc/engine-dom";
import HeroBanner, {
  HOME_CONTENTS,
  PROOF_WHY,
  homeContents,
  numberWord,
  titleBasisText
} from "c/heroBanner";
import getHeader from "@salesforce/apex/ResumeController.getHeader";
import getTimeline from "@salesforce/apex/ResumeController.getTimeline";
import getBuildCounts from "@salesforce/apex/ProjectCardController.getBuildCounts";
import getStats from "@salesforce/apex/PortfolioStatsController.getStats";
import getHomeTestimonials from "@salesforce/apex/TestimonialController.getHomeTestimonials";
import { trackEvent } from "c/analyticsService";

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

jest.mock(
  "@salesforce/apex/PortfolioStatsController.getStats",
  () => {
    const { createApexTestWireAdapter } = require("@salesforce/sfdx-lwc-jest");
    return { default: createApexTestWireAdapter(jest.fn()) };
  },
  { virtual: true }
);

jest.mock(
  "@salesforce/apex/ProjectCardController.getBuildCounts",
  () => {
    const { createApexTestWireAdapter } = require("@salesforce/sfdx-lwc-jest");
    return { default: createApexTestWireAdapter(jest.fn()) };
  },
  { virtual: true }
);

jest.mock(
  "@salesforce/apex/TestimonialController.getHomeTestimonials",
  () => {
    const { createApexTestWireAdapter } = require("@salesforce/sfdx-lwc-jest");
    return { default: createApexTestWireAdapter(jest.fn()) };
  },
  { virtual: true }
);

jest.mock(
  "c/analyticsService",
  () => ({
    __esModule: true,
    trackEvent: jest.fn(),
    EVENTS: { TOUR_OPENED: "tour_opened" }
  }),
  { virtual: true }
);

const HEADER = {
  name: "Ryan Bumstead",
  title: "Salesforce Platform Architect",
  careerObjective: "  The long resume summary.  ",
  heroLine:
    "  Salesforce Platform Architect for higher education and nonprofits  ",
  valueSentence: "  I design Salesforce solutions and build them end to end.  ",
  linkedInUrl: "https://www.linkedin.com/in/example",
  gitHubUrl: "https://github.com/example"
};

const FALLBACK =
  "Salesforce for schools and nonprofits should cost less, change safely and show its work. The case studies below show how I do each.";

function render() {
  const element = createElement("c-hero-banner", { is: HeroBanner });
  document.body.appendChild(element);
  return element;
}

function flush() {
  return Promise.resolve();
}

function text(node) {
  return node.textContent.replace(/\s+/g, " ").trim();
}

function byId(element, id) {
  return element.shadowRoot.querySelector(`[data-id="${id}"]`);
}

describe("c-hero-banner", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    jest.clearAllMocks();
  });

  describe("static hero", () => {
    it("renders the name as the h1, the meta line and the photo without waiting on Apex", () => {
      const element = render();
      const root = element.shadowRoot;
      expect(root.querySelectorAll("h1")).toHaveLength(1);
      expect(text(root.querySelector("h1"))).toBe("Ryan Bumstead");
      expect(text(byId(element, "hero-meta"))).toBe(
        "Senior Solution Consultant at TELUS Digital · Greater Toledo, Ohio"
      );
      const photo = root.querySelector(".hero-photo");
      expect(photo.getAttribute("alt")).toBe("Ryan Bumstead");
      expect(photo.getAttribute("src")).toContain("Portfolio_Headshot");
      expect(photo.getAttribute("width")).toBe("132");
      expect(photo.getAttribute("height")).toBe("132");
    });

    it("keeps the location on one line and the photo at the top of the text from 900px", () => {
      const element = render();
      const location = byId(element, "hero-meta").querySelector(".nowrap");
      expect(text(location)).toBe("Greater Toledo, Ohio");
      const css = require("fs").readFileSync(
        require("path").join(__dirname, "..", "heroBanner.css"),
        "utf8"
      );
      expect(css).toMatch(/\.nowrap \{\s*white-space: nowrap;/);
      const wide = css.slice(css.indexOf("@media (min-width: 900px)"));
      expect(wide).toMatch(/\.hero-photo \{\s*align-self: start;/);
    });

    it("never says Multi-Cloud Strategist or Technical Architect", async () => {
      const element = render();
      getHeader.emit(HEADER);
      await flush();
      const all = element.shadowRoot.textContent;
      expect(all).not.toMatch(/Multi-Cloud Strategist/i);
      expect(all).not.toMatch(/Technical Architect/i);
    });

    it("no longer holds Start here, the pillars, the tour list or numbered eyebrows", () => {
      const element = render();
      const root = element.shadowRoot;
      expect(byId(element, "start-paths")).toBeNull();
      expect(byId(element, "pillar-nav")).toBeNull();
      expect(byId(element, "tour")).toBeNull();
      expect(byId(element, "tour-button")).toBeNull();
      expect(root.querySelector(".section-label")).toBeNull();
      expect(root.querySelectorAll("h2")).toHaveLength(0);
    });
  });

  describe("header wire", () => {
    it("reads the header from getHeader, which takes no parameters", () => {
      render();
      expect(getHeader.getLastConfig()).toEqual({});
    });

    it("shows the title line and the value sentence trimmed, in order under the name", async () => {
      const element = render();
      expect(byId(element, "hero-line")).toBeNull();
      expect(text(byId(element, "hero-value"))).toBe(FALLBACK);
      getHeader.emit(HEADER);
      await flush();
      const line = byId(element, "hero-line");
      const value = byId(element, "hero-value");
      expect(text(line)).toBe(
        "Salesforce Platform Architect for higher education and nonprofits"
      );
      expect(text(value)).toBe(
        "I design Salesforce solutions and build them end to end."
      );
      const name = element.shadowRoot.querySelector("h1");
      // Each sits in a slot that holds its height before the read lands.
      // The meta line and the name sit together in one block, so a phone can set the photo beside it.
      const id = name.parentElement;
      expect(id.classList.contains("hero-id")).toBe(true);
      expect(name.previousElementSibling).toBe(byId(element, "hero-meta"));
      expect(id.nextElementSibling).toBe(line.parentElement);
      expect(line.parentElement.nextElementSibling).toBe(value.parentElement);
      expect(value.parentElement.nextElementSibling).toBe(
        byId(element, "proof-panel")
      );
    });

    it("never shows the resume summary in the hero", async () => {
      const element = render();
      getHeader.emit(HEADER);
      await flush();
      expect(element.shadowRoot.textContent).not.toContain(
        "The long resume summary."
      );
      expect(element.shadowRoot.querySelector(".hero-bio")).toBeNull();
    });

    it("shows no title line and the fallback why line when blank, not text, null or failed", async () => {
      const element = render();
      const none = () =>
        byId(element, "hero-line") === null &&
        text(byId(element, "hero-value")) === FALLBACK;
      getHeader.emit({ ...HEADER, heroLine: "   ", valueSentence: "" });
      await flush();
      expect(none()).toBe(true);

      getHeader.emit({ ...HEADER, heroLine: 42, valueSentence: {} });
      await flush();
      expect(none()).toBe(true);

      getHeader.emit(null);
      await flush();
      expect(none()).toBe(true);

      getHeader.error();
      await flush();
      expect(none()).toBe(true);
      expect(text(element.shadowRoot.querySelector("h1"))).toBe(
        "Ryan Bumstead"
      );
      expect(byId(element, "proof-panel")).not.toBeNull();
    });

    it("shows the value sentence alone when the title line is blank", async () => {
      const element = render();
      getHeader.emit({ ...HEADER, heroLine: null });
      await flush();
      expect(byId(element, "hero-line")).toBeNull();
      expect(
        byId(element, "hero-value").parentElement.previousElementSibling
          .previousElementSibling
      ).toBe(element.shadowRoot.querySelector("h1").parentElement);
    });

    it("keeps the title line slot empty and the why line on the fallback before the header lands", () => {
      const element = render();
      const lineSlot = element.shadowRoot.querySelector(".hero-line-slot");
      const valueSlot = element.shadowRoot.querySelector(".hero-value-slot");
      expect(lineSlot.children).toHaveLength(0);
      expect(valueSlot.children).toHaveLength(1);
      expect(byId(element, "hero-line")).toBeNull();
      expect(text(byId(element, "hero-value"))).toBe(FALLBACK);
    });
  });

  describe("buttons and profile links", () => {
    it("holds two buttons in the proof panel, the tour first, with no case studies button, and leaves the resume to the profile links", () => {
      const element = render();
      const panel = byId(element, "proof-panel");
      const buttons = panel.querySelectorAll(".nc-button");
      expect(Array.from(buttons).map((a) => a.dataset.id)).toEqual([
        "tour-link",
        "docs-link"
      ]);
      expect(element.shadowRoot.querySelectorAll(".nc-button")).toHaveLength(2);
      expect(byId(element, "guest-access-link")).toBeNull();
      expect(element.shadowRoot.querySelector(".hero-actions")).toBeNull();
      expect(byId(element, "case-studies-button")).toBeNull();
      expect(text(element.shadowRoot.querySelector(".hero"))).not.toContain(
        "See the case studies"
      );
      expect(byId(element, "resume-button")).toBeNull();
    });

    it("shows Resume and API docs links before the wire, and GitHub and LinkedIn once it returns", async () => {
      const element = render();
      const keys = () =>
        Array.from(element.shadowRoot.querySelectorAll(".profile-link")).map(
          (a) => a.dataset.key
        );
      expect(keys()).toEqual(["resume", "api-docs"]);

      getHeader.emit(HEADER);
      await flush();
      expect(keys()).toEqual(["github", "linkedin", "resume", "api-docs"]);

      const links = element.shadowRoot.querySelectorAll(".profile-link");
      expect(links[0].getAttribute("href")).toBe(HEADER.gitHubUrl);
      expect(links[0].getAttribute("target")).toBe("_blank");
      expect(links[0].getAttribute("rel")).toBe("noopener noreferrer");
      expect(links[1].getAttribute("href")).toBe(HEADER.linkedInUrl);
      expect(links[2].getAttribute("href")).toBe("/portfolio/resume");
      expect(links[2].hasAttribute("target")).toBe(false);
      expect(links[3].getAttribute("href")).toBe(
        "/portfolio/api-lab/reference"
      );
    });

    it("makes a stored URL with no scheme an absolute https link, and drops an unsafe one", async () => {
      const element = render();
      getHeader.emit({
        ...HEADER,
        linkedInUrl: "www.linkedin.com/in/ryanbumstead",
        // The script URL is the input under test, proving it never renders as a link.
        // eslint-disable-next-line no-script-url
        gitHubUrl: "javascript:alert(1)"
      });
      await flush();

      const links = Array.from(
        element.shadowRoot.querySelectorAll(".profile-link")
      );
      expect(links.map((a) => a.dataset.key)).toEqual([
        "linkedin",
        "resume",
        "api-docs"
      ]);
      expect(links[0].getAttribute("href")).toBe(
        "https://www.linkedin.com/in/ryanbumstead"
      );
    });

    it("adds Trailhead after LinkedIn from the stored profile URL, in a new tab", async () => {
      const element = render();
      getHeader.emit({
        ...HEADER,
        trailheadUrl: " https://www.salesforce.com/trailblazer/example "
      });
      await flush();
      const links = Array.from(
        element.shadowRoot.querySelectorAll(".profile-link")
      );
      expect(links.map((a) => a.dataset.key)).toEqual([
        "github",
        "linkedin",
        "trailhead",
        "resume",
        "api-docs"
      ]);
      const trailhead = links[2];
      expect(text(trailhead)).toBe("Trailhead");
      expect(trailhead.getAttribute("href")).toBe(
        "https://www.salesforce.com/trailblazer/example"
      );
      expect(trailhead.getAttribute("target")).toBe("_blank");
      expect(trailhead.getAttribute("rel")).toBe("noopener noreferrer");
      expect(trailhead.querySelector("svg").getAttribute("aria-hidden")).toBe(
        "true"
      );
    });

    it("draws every icon at the same optical size, with its lowest ink on the bottom edge of its box and a 2 unit stroke", async () => {
      const element = render();
      getHeader.emit({
        ...HEADER,
        trailheadUrl: "https://www.salesforce.com/trailblazer/example"
      });
      await flush();
      // Lowest and highest path y of each drawing in its own 24 unit grid.
      const drawn = {
        github: [1, 22],
        linkedin: [2, 21],
        trailhead: [10, 20],
        resume: [2, 22],
        "api-docs": [6, 18]
      };
      const links = Array.from(
        element.shadowRoot.querySelectorAll(".profile-link")
      );
      expect(links.map((a) => a.dataset.key)).toEqual(Object.keys(drawn));
      const heights = links.map((a) => {
        const svg = a.querySelector("svg");
        const [, y, , h] = svg.getAttribute("viewBox").split(" ").map(Number);
        const group = svg.querySelector("g");
        const match = group
          ? /translate\(\S+ (\S+)\)\s+scale\((\S+)\)/.exec(
              group.getAttribute("transform")
            )
          : null;
        const ty = match ? Number(match[1]) : 0;
        const scale = match ? Number(match[2]) : 1;
        // Rendered stroke stays 2 units however much the drawing is scaled.
        expect(Number(svg.getAttribute("stroke-width")) * scale).toBeCloseTo(
          2,
          1
        );
        const [low, high] = drawn[a.dataset.key];
        const inkBottom = high * scale + ty + 1;
        const inkTop = low * scale + ty - 1;
        expect(inkBottom).toBeCloseTo(y + h, 1);
        expect(a.querySelector(".profile-label").textContent.trim()).toBe(
          a.textContent.trim()
        );
        return inkBottom - inkTop;
      });
      // The wide drawings (Trailhead, API docs) are drawn smaller than the tall ones, so they
      // read as the same optical size. Every ink height stays between 17 and 23 units.
      heights.forEach((h) => {
        expect(h).toBeGreaterThanOrEqual(17);
        expect(h).toBeLessThanOrEqual(23);
      });
    });

    it("shows no Trailhead link when the URL is missing or unsafe, and fixes a bare domain", async () => {
      const element = render();
      const keys = () =>
        Array.from(element.shadowRoot.querySelectorAll(".profile-link")).map(
          (a) => a.dataset.key
        );
      getHeader.emit(HEADER);
      await flush();
      expect(keys()).not.toContain("trailhead");
      // The script URL is the input under test, proving it never renders as a link.
      // eslint-disable-next-line no-script-url
      getHeader.emit({ ...HEADER, trailheadUrl: "javascript:alert(1)" });
      await flush();
      expect(keys()).not.toContain("trailhead");
      getHeader.emit({
        ...HEADER,
        trailheadUrl: "www.salesforce.com/trailblazer/example"
      });
      await flush();
      expect(
        element.shadowRoot
          .querySelector('.profile-link[data-key="trailhead"]')
          .getAttribute("href")
      ).toBe("https://www.salesforce.com/trailblazer/example");
    });
  });

  describe("tour link", () => {
    function click(element) {
      const event = new MouseEvent("click", {
        bubbles: true,
        cancelable: true
      });
      byId(element, "tour-link").dispatchEvent(event);
      return event;
    }

    afterEach(() => {
      window.sessionStorage.clear();
    });

    it("is the primary button, in the proof panel before the architecture button, to the first stop, with the tour minutes", () => {
      const element = render();
      const link = byId(element, "tour-link");
      expect(link.tagName).toBe("A");
      expect(link.getAttribute("href")).toBe(
        "/portfolio/business-architecture"
      );
      expect(text(link)).toBe("Take the 14 minute tour →");
      expect(link.classList.contains("nc-button")).toBe(true);
      expect(link.classList.contains("nc-button_secondary")).toBe(false);
      expect(link.querySelector('[aria-hidden="true"]').textContent).toBe("→");
      expect(byId(element, "proof-panel").contains(link)).toBe(true);
    });

    it("starts the tour and lets the link go to the first stop, sending no tour_opened", () => {
      const started = jest.fn();
      document.addEventListener("portfolio-tour-start", started);
      const element = render();
      const event = click(element);
      document.removeEventListener("portfolio-tour-start", started);
      expect(window.sessionStorage.getItem("portfolio-tour")).toBe("1");
      expect(started).toHaveBeenCalledTimes(1);
      expect(event.defaultPrevented).toBe(false);
      expect(trackEvent).not.toHaveBeenCalled();
    });

    it("still follows the link when storage is blocked", () => {
      const setItem = jest
        .spyOn(Storage.prototype, "setItem")
        .mockImplementation(() => {
          throw new Error("blocked");
        });
      const element = render();
      const event = click(element);
      setItem.mockRestore();
      expect(event.defaultPrevented).toBe(false);
      expect(window.sessionStorage.getItem("portfolio-tour")).toBeNull();
    });
  });

  describe("why line and proof panel", () => {
    it("shows the record's value sentence as the one why line, and the fallback when it is blank", async () => {
      const element = render();
      getHeader.emit({ ...HEADER, valueSentence: "  Tuned in the record.  " });
      await flush();
      expect(text(byId(element, "hero-value"))).toBe("Tuned in the record.");
      getHeader.emit({ ...HEADER, valueSentence: "   " });
      await flush();
      expect(text(byId(element, "hero-value"))).toBe(FALLBACK);
      getHeader.emit({ ...HEADER, valueSentence: undefined });
      await flush();
      expect(text(byId(element, "hero-value"))).toBe(FALLBACK);
    });

    it("renders only one line under the headline", async () => {
      const element = render();
      getHeader.emit(HEADER);
      await flush();
      expect(byId(element, "hero-why")).toBeNull();
      expect(element.shadowRoot.querySelectorAll(".hero-value")).toHaveLength(
        1
      );
    });

    it("says the site runs on Salesforce, with no stats line until counts return", () => {
      const element = render();
      expect(text(byId(element, "proof-why"))).toBe(PROOF_WHY);
      expect(text(byId(element, "proof-how"))).toBe(
        "Each case study, stat and timeline entry is a record in it, served through my own API."
      );
      expect(byId(element, "proof-stats")).toBeNull();
      expect(byId(element, "proof-note")).toBeNull();
    });

    it("says what the title line rests on, right under it, and only while the title line shows", async () => {
      const element = render();
      expect(byId(element, "hero-basis")).toBeNull();
      getHeader.emit(HEADER);
      await flush();
      const basis = text(byId(element, "hero-basis"));
      expect(basis).toBe(titleBasisText(0));
      expect(basis).toContain("Application Architect work since 2021");
      expect(basis).not.toContain("Architect level certification");
      const slot = byId(element, "hero-line").parentElement;
      expect(Array.from(slot.children).map((el) => el.dataset.id)).toEqual([
        "hero-line",
        "hero-basis"
      ]);
      getHeader.emit({ ...HEADER, heroLine: "" });
      await flush();
      expect(byId(element, "hero-basis")).toBeNull();
    });

    it("names the certifications the section shows, as a word up to ten", async () => {
      const element = render();
      getHeader.emit(HEADER);
      getTimeline.emit({
        certifications: [
          { id: "c1", name: "Certified One" },
          { id: "c2", name: "Certified Two" },
          { id: "c3", name: "  " },
          { id: "c4", name: "Certified Four" }
        ]
      });
      await flush();
      expect(text(byId(element, "hero-basis"))).toBe(
        "Based on my freelance Application Architect work since 2021, the case studies below and my three certifications."
      );
      getTimeline.error();
      await flush();
      expect(text(byId(element, "hero-basis"))).toBe(
        "Based on my freelance Application Architect work since 2021, the case studies below and my certifications."
      );
    });

    it("writes the count as a word to ten and as digits above", () => {
      expect(numberWord(0)).toBe("zero");
      expect(numberWord(7)).toBe("seven");
      expect(numberWord(10)).toBe("ten");
      expect(numberWord(11)).toBe("11");
      expect(titleBasisText(1)).toContain("my one certification.");
      expect(titleBasisText(12)).toContain("my 12 certifications.");
      expect(titleBasisText(undefined)).toContain("and my certifications.");
    });

    it("says why the site is built from my org, ahead of how it works", () => {
      const element = render();
      expect(text(byId(element, "proof-why"))).toBe(
        "I built this site from my own Salesforce org so you can check every claim."
      );
      const intro = byId(element, "proof-intro");
      expect(Array.from(intro.children).map((el) => el.dataset.id)).toEqual([
        "proof-why",
        "proof-how"
      ]);
    });

    it("hides how the site works on a phone only, and keeps the why line and the buttons", () => {
      const css = require("fs").readFileSync(
        require("path").join(__dirname, "..", "heroBanner.css"),
        "utf8"
      );
      expect(css).toMatch(
        /@media \(max-width: 559\.98px\) \{\s*\.proof-how \{\s*display: none;/
      );
      expect(css).not.toMatch(/\.proof-intro \{\s*display: none/);
      const element = render();
      expect(byId(element, "proof-intro")).not.toBeNull();
      expect(byId(element, "proof-why")).not.toBeNull();
      expect(byId(element, "tour-link")).not.toBeNull();
      expect(byId(element, "docs-link")).not.toBeNull();
    });

    it("keeps each count whole and carries its separator with it, so no line ends on a dot", async () => {
      const element = render();
      getBuildCounts.emit({
        apexPassed: 1234,
        coverage: 99.1,
        jestPassed: 567
      });
      await flush();
      const parts = Array.from(
        byId(element, "proof-stats").querySelectorAll(".proof-part")
      );
      expect(parts.map((part) => part.textContent)).toEqual([
        "1,234 Apex tests passing at the last successful deploy",
        " · 99.1% of Apex lines covered",
        " · 567 Jest tests passing"
      ]);
      expect(parts[0].querySelector(".proof-sep")).toBeNull();
      expect(parts[1].querySelector(".proof-sep").textContent).toBe(" · ");
    });

    it("lets a count wrap inside itself at every width, so the clip never cuts a word", () => {
      const css = require("fs").readFileSync(
        require("path").join(__dirname, "..", "heroBanner.css"),
        "utf8"
      );
      expect(css).toMatch(
        /\.proof-part \{\s*min-width: 0;\s*white-space: normal;/
      );
      expect(css).not.toMatch(/\.proof-part \{\s*white-space: nowrap/);
    });

    it("puts the day of the last successful deploy beside the counts, in UTC", async () => {
      const element = render();
      getBuildCounts.emit({ apexPassed: 1234, coverage: 91, jestPassed: 567 });
      getStats.emit({ latestTestsAt: "2026-12-11T23:30:00.000Z" });
      await flush();
      expect(text(byId(element, "proof-stats"))).toBe(
        "1,234 Apex tests passing at the last successful deploy, Dec 11, 2026 · 91.0% of Apex lines covered · 567 Jest tests passing at that deploy"
      );
    });

    it("leaves the day out when the stats have no completion time or fail", async () => {
      const element = render();
      getBuildCounts.emit({ apexPassed: 1234, coverage: 91, jestPassed: 567 });
      getStats.emit({ latestTestsAt: null });
      await flush();
      expect(text(byId(element, "proof-stats"))).toBe(
        "1,234 Apex tests passing at the last successful deploy · 91.0% of Apex lines covered · 567 Jest tests passing"
      );
      getStats.error();
      await flush();
      expect(text(byId(element, "proof-stats"))).not.toContain("Dec");
    });

    it("joins the live counts in one line", async () => {
      const element = render();
      getBuildCounts.emit({
        apexPassed: 1234,
        coverage: 91,
        jestPassed: 567
      });
      await flush();
      expect(text(byId(element, "proof-stats"))).toBe(
        "1,234 Apex tests passing at the last successful deploy · 91.0% of Apex lines covered · 567 Jest tests passing"
      );
    });

    it("says under the counts that they are this site's own tests and links Delivery", async () => {
      const element = render();
      getBuildCounts.emit({ apexPassed: 1234, coverage: 91, jestPassed: 567 });
      await flush();
      expect(text(byId(element, "proof-note"))).toBe(
        "These are this site's own tests, not client results. Delivery shows each run."
      );
      expect(byId(element, "proof-link").getAttribute("href")).toBe(
        "/portfolio/delivery"
      );
    });

    it("drops each part whose count is missing, and the line without an Apex count", async () => {
      const element = render();
      getBuildCounts.emit({ apexPassed: 40, coverage: 0, jestPassed: 12 });
      await flush();
      expect(text(byId(element, "proof-stats"))).toBe(
        "40 Apex tests passing at the last successful deploy · 12 Jest tests passing"
      );
      getBuildCounts.emit({ coverage: 90, jestPassed: 12 });
      await flush();
      expect(byId(element, "proof-stats")).toBeNull();
      getBuildCounts.error();
      await flush();
      expect(byId(element, "proof-stats")).toBeNull();
    });

    it("puts the counts, then both buttons, then the sentence, with no box around them", async () => {
      const element = render();
      getBuildCounts.emit({ apexPassed: 1234, coverage: 91, jestPassed: 567 });
      await flush();
      const proof = byId(element, "proof-panel");
      expect(proof.classList.contains("hero-proof")).toBe(true);
      expect(
        Array.from(proof.children).map((el) => el.dataset.id || el.className)
      ).toEqual(["proof-stats", "proof-note", "proof-actions", "proof-intro"]);
      const css = require("fs").readFileSync(
        require("path").join(__dirname, "..", "heroBanner.css"),
        "utf8"
      );
      const rule = css.match(/\.hero-proof \{([^}]*)\}/)[1];
      expect(rule).not.toMatch(/(^|\s)(border|padding|background):/);
      expect(css).not.toMatch(/\.proof-panel/);
    });

    it("keeps every word of the proof sentence in the hero", () => {
      const element = render();
      expect(text(element.shadowRoot.querySelector(".hero"))).toContain(
        "Each case study, stat and timeline entry is a record in it, served through my own API."
      );
    });

    it("holds the architecture button as the one secondary button", () => {
      const element = render();
      const docs = byId(element, "docs-link");
      expect(text(docs)).toBe("Read the architecture docs →");
      expect(docs.getAttribute("href")).toBe("/portfolio/docs");
      expect(docs.classList.contains("nc-button_secondary")).toBe(true);
    });

    it("draws no chips and no proof strip", () => {
      const element = render();
      expect(byId(element, "proof-strip")).toBeNull();
      expect(element.shadowRoot.querySelector(".proof-item")).toBeNull();
      expect(text(element.shadowRoot)).not.toMatch(/On Salesforce since/);
    });

    it("has one primary button only", () => {
      const element = render();
      expect(
        element.shadowRoot.querySelectorAll(
          ".nc-button:not(.nc-button_secondary)"
        )
      ).toHaveLength(1);
    });
  });
});

describe("c-hero-banner view source", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
  });

  it("renders one View source control with the heroBanner key, in the links row after the profile links", () => {
    const element = render();
    const controls = element.shadowRoot.querySelectorAll("c-view-source");
    expect(controls).toHaveLength(1);
    expect(controls[0].sourceKey).toBe("heroBanner");
    const nav = element.shadowRoot.querySelector(".profile-links");
    expect(
      nav.compareDocumentPosition(controls[0]) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    expect(controls[0].closest(".hero-proof")).toBeNull();
    const row = element.shadowRoot.querySelector('[data-id="hero-links"]');
    expect(row.contains(nav)).toBe(true);
    expect(row.contains(controls[0])).toBe(true);
  });
});

describe("c-hero-banner contents pills", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
  });

  it("draws the home contents pills under the hero, after the hero section", () => {
    const element = render();
    const pills = byId(element, "hero-contents");
    expect(pills).not.toBeNull();
    expect(pills.contents).toBe(homeContents(false));
    expect(
      element.shadowRoot.querySelector("section.hero + c-contents-pills")
    ).toBe(pills);
  });

  describe("What people say pill", () => {
    const labels = (element) =>
      byId(element, "hero-contents")
        .contents.split("|")
        .map((part) => part.split("=")[0]);

    it("is left out until a testimonial is approved, and the other pills keep their order", async () => {
      const element = render();
      expect(labels(element)).toEqual([
        "Case studies",
        "Six pillars",
        "Experience",
        "Certifications",
        "Get in touch"
      ]);
      getHomeTestimonials.emit([]);
      await flush();
      expect(labels(element)).not.toContain("What people say");
      getHomeTestimonials.error();
      await flush();
      expect(labels(element)).not.toContain("What people say");
      getHomeTestimonials.emit(null);
      await flush();
      expect(labels(element)).not.toContain("What people say");
    });

    it("shows between Certifications and Get in touch once the section has a quote", async () => {
      const element = render();
      getHomeTestimonials.emit([{ sentence: "  A real quote.  " }]);
      await flush();
      expect(byId(element, "hero-contents").contents).toBe(HOME_CONTENTS);
      expect(labels(element)).toEqual([
        "Case studies",
        "Six pillars",
        "Experience",
        "Certifications",
        "What people say",
        "Get in touch"
      ]);
    });

    it("counts a quote with no text as no section, as the section itself does", async () => {
      const element = render();
      getHomeTestimonials.emit([{ sentence: "   " }, null, { sentence: 5 }]);
      await flush();
      expect(labels(element)).not.toContain("What people say");
    });

    it("hides the pill again when the section goes away", async () => {
      const element = render();
      getHomeTestimonials.emit([{ sentence: "Quote" }]);
      await flush();
      expect(labels(element)).toContain("What people say");
      getHomeTestimonials.emit([]);
      await flush();
      expect(labels(element)).not.toContain("What people say");
    });

    it("builds the pills from the full list in one place", () => {
      expect(homeContents(true)).toBe(HOME_CONTENTS);
      expect(homeContents(false)).not.toContain("testimonials");
      expect(homeContents(false).split("|")).toHaveLength(5);
    });
  });

  it("names every home section once, in page order", () => {
    expect(HOME_CONTENTS.split("|").map((part) => part.split("=")[1])).toEqual([
      "case-studies",
      "pillars",
      "experience",
      "certifications",
      "testimonials",
      "contact"
    ]);
  });
});

describe("c-hero-banner art", () => {
  const originalMatchMedia = window.matchMedia;

  function setReduced(reduced) {
    window.matchMedia = jest.fn(() => ({
      matches: reduced,
      addEventListener: jest.fn(),
      removeEventListener: jest.fn()
    }));
  }

  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    window.matchMedia = originalMatchMedia;
    jest.clearAllMocks();
  });

  it("draws the grid, its path and nine nodes, hidden from assistive technology", () => {
    setReduced(false);
    const element = render();
    const art = byId(element, "hero-art");
    expect(art.getAttribute("aria-hidden")).toBe("true");
    expect(art.querySelectorAll("path.art-grid").length).toBeGreaterThan(10);
    expect(art.querySelectorAll("path.art-link")).toHaveLength(8);
    expect(art.querySelectorAll("circle")).toHaveLength(9);
  });

  it("is the hero's own third column from 900px, beside the text and never behind it", () => {
    const css = require("fs").readFileSync(
      require("path").join(__dirname, "..", "heroBanner.css"),
      "utf8"
    );
    const wide = css.slice(css.indexOf("@media (min-width: 900px)"));
    expect(wide).toMatch(
      /\.hero \{[^}]*grid-template-columns: 132px minmax\(0, 1fr\) minmax\(12rem, 26%\)/
    );
    expect(wide).toMatch(/\.hero-art \{[^}]*grid-column: 3/);
    expect(css).not.toMatch(/\.hero-art \{[^}]*position: absolute/);
    expect(css).toMatch(/\.hero-art \{\s*display: none;/);
  });

  it("lets the nodes glow only while motion is allowed", async () => {
    setReduced(false);
    const element = render();
    expect(byId(element, "hero-art").getAttribute("class")).toContain(
      "hero-art-live"
    );
    document.dispatchEvent(
      new CustomEvent("portfolio-motion", { detail: { reduced: true } })
    );
    await flush();
    expect(byId(element, "hero-art").getAttribute("class")).not.toContain(
      "hero-art-live"
    );
  });

  it("keeps the nodes still when the system asks for reduced motion", () => {
    setReduced(true);
    const element = render();
    expect(byId(element, "hero-art").getAttribute("class")).toBe("hero-art");
  });
});
