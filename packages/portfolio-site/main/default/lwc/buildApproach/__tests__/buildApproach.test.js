/**
 * @description       : Unit tests for buildApproach LWC.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @Created           : 12/11/2026
 **/
import { createElement } from "@lwc/engine-dom";
import BuildApproach, { HEADING, LINK_LABEL, NOTE } from "c/buildApproach";

jest.mock(
  "@salesforce/community/basePath",
  () => ({ __esModule: true, default: "/portfolio" }),
  { virtual: true }
);

function mount() {
  const element = createElement("c-build-approach", { is: BuildApproach });
  document.body.appendChild(element);
  return element;
}

function text(element, selector) {
  const node = element.shadowRoot.querySelector(selector);
  return node ? node.textContent.replace(/\s+/g, " ").trim() : null;
}

describe("c-build-approach", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
  });

  it("has an h2 heading tied to its section", () => {
    const element = mount();
    const heading = element.shadowRoot.querySelector("h2");
    const section = element.shadowRoot.querySelector("section");
    expect(heading.textContent.trim()).toBe(HEADING);
    expect(HEADING).toBe("How I build");
    expect(section.getAttribute("aria-labelledby")).toBe(heading.id);
  });

  it("says who designs, who reviews, where AI tools come in and who is accountable", () => {
    const element = mount();
    const note = text(element, "[data-id='approach-text']");
    expect(note).toBe(NOTE);
    expect(note).toContain(
      "I design the systems, make the decisions and review"
    );
    expect(note).toContain("AI tools write much of the code");
    expect(note).toContain(
      "Every change passes tests and static analysis on its pull request"
    );
    expect(note).toContain(
      "each production deploy needs my approval and a signed permit, shown on the Governance page"
    );
    expect(note).toContain("I am accountable for every change");
  });

  it("speaks of AI tools in general words only", () => {
    const capitalised = NOTE.split(/[.:]\s+/).flatMap((sentence) =>
      sentence
        .split(" ")
        .slice(1)
        .filter((word) => /^[A-Z][a-z]/.test(word))
    );
    expect(capitalised).toEqual(["Governance"]);
  });

  it("links the Governance page", () => {
    const element = mount();
    const link = element.shadowRoot.querySelector("[data-id='approach-link']");
    expect(link.getAttribute("href")).toBe("/portfolio/governance");
    expect(link.textContent.trim()).toBe(LINK_LABEL);
  });
});
