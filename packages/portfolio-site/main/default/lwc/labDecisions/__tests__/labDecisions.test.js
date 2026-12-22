/**
 * @description       : Unit tests for labDecisions: each lab shows its own decisions, each named
 *                      as a question with what I chose and what I weighed against it, and a
 *                      lab it does not know shows nothing.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @Created           : 12/11/2026
 **/
import { createElement } from "@lwc/engine-dom";
import LabDecisions, { DECISIONS } from "c/labDecisions";

function render(lab) {
  const element = createElement("c-lab-decisions", { is: LabDecisions });
  if (lab !== undefined) {
    element.lab = lab;
  }
  document.body.appendChild(element);
  return element;
}

const texts = (element, selector) =>
  Array.from(element.shadowRoot.querySelectorAll(selector)).map((node) =>
    node.textContent.replace(/\s+/g, " ").trim()
  );

describe("c-lab-decisions", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
  });

  it("shows the API Lab decisions, each with a question, what I chose and the options weighed", () => {
    const element = render("api");
    expect(texts(element, "h2")).toEqual(["Alternatives considered"]);
    expect(texts(element, "h3")).toEqual([
      "How should an evaluator get access to the API?",
      "How should the API version be chosen?"
    ]);
    expect(texts(element, '[data-id="chose"]')[0]).toMatch(/^I chose/);
    expect(
      element.shadowRoot.querySelectorAll('[data-id="option"]')
    ).toHaveLength(6);
    expect(texts(element, ".decision-source")).toEqual([
      "Record: ADR-028",
      "Record: ADR-026"
    ]);
  });

  it("shows the AI Lab decisions, with the deferred proxy under its own question", () => {
    const element = render("ai");
    expect(texts(element, "h3")).toEqual([
      "How should the site write a cover letter and still answer when a provider fails?",
      "Should an edge proxy sit in front of the AI calls?"
    ]);
    expect(texts(element, '[data-id="option"]').join(" ")).toContain(
      "One AI provider with no fallback"
    );
    expect(
      element.shadowRoot.querySelectorAll('[data-id="option"]')
    ).toHaveLength(4);
  });

  it("says what an ADR is before the first record is named, on both labs", () => {
    ["api", "ai"].forEach((lab) => {
      const all = render(lab).shadowRoot.textContent.replace(/\s+/g, " ");
      expect(all).toContain("an architecture decision record, or ADR,");
      expect(all.indexOf("architecture decision record")).toBeLessThan(
        all.indexOf("Record: ADR-")
      );
    });
  });

  it("starts every decision with what I chose and gives every option a reason", () => {
    Object.values(DECISIONS)
      .flat()
      .forEach((decision) => {
        expect(decision.chose).toMatch(/^I (chose|deferred)/);
        expect(decision.options.length).toBeGreaterThan(0);
        decision.options.forEach((option) => {
          expect(option.name.length).toBeGreaterThan(5);
          expect(option.why.length).toBeGreaterThan(20);
        });
      });
  });

  it("keeps a real space between each option's name and its reason", () => {
    ["api", "ai"].forEach((lab) => {
      const element = render(lab);
      const options = element.shadowRoot.querySelectorAll('[data-id="option"]');
      expect(options.length).toBeGreaterThan(0);
      options.forEach((option) => {
        expect(option.textContent).toMatch(/[a-z0-9)]\. \S/);
        expect(option.textContent).not.toMatch(/[a-z0-9)]\.[A-Z]/);
        const name = option.querySelector(".option-name");
        expect(name.textContent.endsWith(". ")).toBe(true);
      });
    });
  });

  it("shows nothing for a lab it does not know", () => {
    expect(render("other").shadowRoot.querySelector("section")).toBeNull();
  });
});
