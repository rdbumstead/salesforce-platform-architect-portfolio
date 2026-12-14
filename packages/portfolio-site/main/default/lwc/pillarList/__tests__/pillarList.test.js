/**
 * @description       : Unit tests for pillarList: the heading, one link row for each stop of the
 *                      tour in order (the live pillars, then GlassOps) with its name, summary and
 *                      minutes and no letter, a link to the stop's own page, a pillar in progress
 *                      left out, and the tour link.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @Created           : 12/07/2026
 **/
import { jumpTo } from "c/sectionJump";
import { createElement } from "lwc";
import PillarList from "c/pillarList";
import { TOUR_STOPS, PILLARS, TOUR_MINUTES } from "c/pillarData";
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
    expect(
      element.shadowRoot.querySelector('[data-id="pillars-intro"]').textContent
    ).toMatch(/one small task at each stop/);
  });

  it("lists one row for each tour stop, in tour order, with its page name, summary and minutes, and no letter", () => {
    const element = render();
    const found = rows(element);
    expect(found).toHaveLength(TOUR_STOPS.length);
    expect(found).toHaveLength(7);
    found.forEach((row, index) => {
      const pillar = TOUR_STOPS[index];
      expect(row.querySelector(".letter")).toBeNull();
      expect(row.querySelector(".name").textContent).toBe(pillar.pageLabel);
      expect(row.querySelector(".summary").textContent).toBe(pillar.summary);
      expect(row.querySelector('[data-id="pillar-minutes"]').textContent).toBe(
        `${pillar.tourMinutes} min`
      );
    });
  });

  it("makes each row one link to that pillar's page", () => {
    const element = render();
    rows(element).forEach((row, index) => {
      const links = row.querySelectorAll("a");
      expect(links).toHaveLength(1);
      expect(links[0].getAttribute("href")).toBe(TOUR_STOPS[index].href);
    });
    expect(PILLARS.filter((pillar) => pillar.inProgress)).toHaveLength(0);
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
