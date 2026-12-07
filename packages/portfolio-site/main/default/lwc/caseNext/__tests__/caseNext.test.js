/**
 * @description       : Unit tests for caseNext: the next case study for each page, the wrap from
 *                      the last to the first, the link address and a blank or unknown key.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @Created           : 12/07/2026
 **/
import { createElement } from "@lwc/engine-dom";
import CaseNext, { CASES, nextCase } from "c/caseNext";

jest.mock(
  "@salesforce/community/basePath",
  () => ({ __esModule: true, default: "/portfolio" }),
  { virtual: true }
);

function mount(current) {
  const element = createElement("c-case-next", { is: CaseNext });
  element.current = current;
  document.body.appendChild(element);
  return element;
}

describe("c-case-next", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
  });

  it.each([
    ["nonprofit-solutions", "business-architecture", "Business Architecture"],
    ["business-architecture", "delivery", "Delivery"],
    ["delivery", "glassops", "GlassOps"],
    ["glassops", "nonprofit-solutions", "Solution Architecture"]
  ])(
    "after %s comes %s, and the last wraps to the first",
    (from, to, title) => {
      const element = mount(from);
      const link = element.shadowRoot.querySelector('[data-id="next-case"]');
      expect(link.getAttribute("href")).toBe(`/portfolio/${to}`);
      expect(link.querySelector(".next-title").textContent).toBe(title);
      expect(link.querySelector(".next-label").textContent).toBe(
        "Next case study"
      );
    }
  );

  it.each([undefined, "", "  ", "home", "constructor"])(
    "draws nothing for the key %p",
    (key) => {
      const element = mount(key);
      expect(element.shadowRoot.querySelector("a")).toBeNull();
    }
  );

  it("lists the four case studies once each", () => {
    expect(CASES.map((item) => item.key)).toEqual([
      "nonprofit-solutions",
      "business-architecture",
      "delivery",
      "glassops"
    ]);
    expect(nextCase("unknown")).toBeNull();
  });
});
