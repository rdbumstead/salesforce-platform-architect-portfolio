/**
 * @description       : Unit tests for pillarList: the heading and its count, one link row for
 *                      each live pillar in tour order with its name, summary and minutes and no
 *                      letter, no GlassOps row because it is not a pillar, what a pillar is in the
 *                      intro, and the tour link.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @Created           : 12/07/2026
 **/
import { jumpTo } from "c/sectionJump";
import { createElement } from "lwc";
import PillarList, { countWord } from "c/pillarList";
import {
  PILLARS,
  LIVE_PILLARS,
  GLASSOPS_STOP,
  PILLAR_DEFINITION,
  TOUR_MINUTES
} from "c/pillarData";
import { startTour } from "c/tourBar";

jest.mock(
  "@salesforce/community/basePath",
  () => ({ __esModule: true, default: "/portfolio" }),
  { virtual: true }
);

jest.mock("c/tourBar", () => ({
  startTour: jest.fn(),
  firstStopHref: jest.fn(() => "/business-architecture")
}));

function render() {
  const element = createElement("c-pillar-list", { is: PillarList });
  document.body.appendChild(element);
  return element;
}

const rows = (element) =>
  Array.from(element.shadowRoot.querySelectorAll('[data-id="pillar"]'));

describe("c-pillar-list", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    jest.clearAllMocks();
  });

  it("heads the section Six pillars, one tour, as an h2 with an intro", () => {
    const element = render();
    const heading = element.shadowRoot.querySelector("h2");
    expect(heading.textContent.trim()).toBe("Six pillars, one tour");
    expect(heading.id).toMatch(/^pillars-heading/);
    expect(
      element.shadowRoot
        .querySelector("section")
        .getAttribute("aria-labelledby")
    ).toBe(heading.id);
    const intro = element.shadowRoot.querySelector(
      '[data-id="pillars-intro"]'
    ).textContent;
    expect(intro.startsWith(PILLAR_DEFINITION)).toBe(true);
    expect(intro).toMatch(/one small task at each stop/);
    expect(intro).toMatch(/all six pillars, then GlassOps/);
  });

  it("counts in the heading exactly the rows it lists", () => {
    const element = render();
    const word = element.shadowRoot
      .querySelector("h2")
      .textContent.trim()
      .split(" ")[0]
      .toLowerCase();
    expect(word).toBe(countWord(rows(element).length));
    expect(rows(element)).toHaveLength(LIVE_PILLARS.length);
  });

  it("says a count as a word up to ten and as digits past it", () => {
    expect(countWord(5)).toBe("five");
    expect(countWord(10)).toBe("ten");
    expect(countWord(12)).toBe("12");
  });

  it("lists one row for each live pillar, in tour order, with its page name, summary and minutes, and no letter", () => {
    const element = render();
    const found = rows(element);
    expect(found).toHaveLength(6);
    found.forEach((row, index) => {
      const pillar = LIVE_PILLARS[index];
      const link = row.querySelector('[data-id="pillar-link"]');
      expect(row.querySelector(".letter")).toBeNull();
      expect(link.querySelector(".name").textContent).toBe(pillar.pageLabel);
      expect(link.querySelector(".summary").textContent).toBe(pillar.summary);
      expect(link.querySelector('[data-id="pillar-minutes"]').textContent).toBe(
        `${pillar.tourMinutes} min`
      );
    });
  });

  it("makes each pillar row a link to that pillar's page", () => {
    const element = render();
    rows(element).forEach((row, index) => {
      expect(
        row.querySelector('[data-id="pillar-link"]').getAttribute("href")
      ).toBe(LIVE_PILLARS[index].href);
    });
    expect(PILLARS.filter((pillar) => pillar.inProgress)).toHaveLength(0);
  });

  it("links the pillars only, each once and in order, with GlassOps named in the intro and not in the list", () => {
    const element = render();
    const hrefs = Array.from(
      element.shadowRoot.querySelectorAll('[data-id="pillar-list"] a')
    ).map((link) => link.getAttribute("href"));
    expect(hrefs).toEqual(LIVE_PILLARS.map((pillar) => pillar.href));
    expect(hrefs).not.toContain(GLASSOPS_STOP.href);
    expect(
      element.shadowRoot.querySelector('[data-id="pillar-list"]').textContent
    ).not.toMatch(/GlassOps/);
  });

  it("names the tour with its minutes, starts it on click and keeps the first stop as the link", () => {
    const element = render();
    const tour = element.shadowRoot.querySelector('[data-id="tour-link"]');
    expect(tour.textContent).toMatch(
      new RegExp(`Take the ${TOUR_MINUTES} minute tour`)
    );
    expect(tour.getAttribute("href")).toBe("/business-architecture");
    tour.click();
    expect(startTour).toHaveBeenCalledTimes(1);
  });
});

describe("c-pillar-list contents pills", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
  });

  const mountForJump = () => Promise.resolve(render());

  it("scrolls to and focuses the pillars section when a pill asks for it", async () => {
    const element = await mountForJump();
    const target = element.shadowRoot.querySelector('[data-section="pillars"]');
    expect(target).not.toBeNull();
    target.scrollIntoView = jest.fn();
    const focus = jest.spyOn(target, "focus");
    expect(jumpTo("pillars")).toBe(true);
    expect(target.scrollIntoView).toHaveBeenCalledWith(
      expect.objectContaining({ block: "start" })
    );
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
    expect(target.getAttribute("tabindex")).toBe("-1");
  });

  it("stops listening for a jump once it is removed", async () => {
    const element = await mountForJump();
    const target = element.shadowRoot.querySelector('[data-section="pillars"]');
    target.scrollIntoView = jest.fn();
    document.body.removeChild(element);
    jumpTo("pillars");
    expect(target.scrollIntoView).not.toHaveBeenCalled();
  });
});
