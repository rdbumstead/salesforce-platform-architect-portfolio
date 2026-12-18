/**
 * @description       : Unit tests for businessArchitectureSections.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @Created           : 10/26/2026
 **/
import { createElement } from "@lwc/engine-dom";
import BusinessArchitectureSections, {
  APPROACH_HUB,
  APPROACH_LEAD,
  APPROACH_MAPS,
  CONTEXT_PROBLEM,
  CONTEXT_SERVICES,
  OUTCOME_DESIGN,
  OUTCOME_PROPOSED,
  SECTIONS,
  STEP_OUTCOMES,
  STEP_OUTCOME_LEADS,
  WALKTHROUGH_STEPS
} from "c/businessArchitectureSections";
import { jumpTo } from "c/sectionJump";

jest.mock(
  "c/motionPreference",
  () => ({ scrollBehavior: jest.fn(() => "auto") }),
  { virtual: true }
);

function build(section) {
  const element = createElement("c-business-architecture-sections", {
    is: BusinessArchitectureSections
  });
  if (section !== undefined) {
    element.section = section;
  }
  document.body.appendChild(element);
  return element;
}

function text(element, id) {
  return element.shadowRoot
    .querySelector(`[data-id="${id}"]`)
    .textContent.replace(/\s+/g, " ")
    .trim();
}

describe("c-business-architecture-sections", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
  });

  it("draws a heading before the steps and labels the section by it", () => {
    const element = build();
    const heading = element.shadowRoot.querySelector("h2.walkthrough-heading");
    const section = element.shadowRoot.querySelector("section");
    expect(heading.textContent.trim()).toBe("The walkthrough");
    expect(section.getAttribute("aria-labelledby")).toBe(heading.id);
    expect(
      section.compareDocumentPosition(heading) &
        Node.DOCUMENT_POSITION_CONTAINED_BY
    ).toBeTruthy();
  });

  it("lists all eight steps in order as an ordered list", () => {
    const element = build();
    const items = element.shadowRoot.querySelectorAll("ol.steps > li");
    expect(items).toHaveLength(8);
    expect(WALKTHROUGH_STEPS).toHaveLength(8);
    items.forEach((li, i) => {
      expect(li.querySelector(".step-text").textContent.trim()).toBe(
        WALKTHROUGH_STEPS[i]
      );
    });
  });

  it("draws the business outcome under each step that has one, and nothing under the rest", () => {
    const element = build();
    const items = element.shadowRoot.querySelectorAll("ol.steps > li");
    expect(STEP_OUTCOMES).toHaveLength(WALKTHROUGH_STEPS.length);
    const drawn = Array.from(items).map((li) => {
      const outcome = li.querySelector('[data-id="step-outcome"]');
      return outcome ? outcome.textContent.replace(/\s+/g, " ").trim() : null;
    });
    const expected = STEP_OUTCOMES.map((line, i) => {
      return line ? `${STEP_OUTCOME_LEADS[i]} ${line}` : null;
    });
    expect(drawn).toEqual(expected);
    expect(STEP_OUTCOMES).toEqual([
      null,
      "Designed so each partner has one home, where departments see each other's work with that partner.",
      null,
      null,
      null,
      "Leadership had no shared investment numbers, and the design puts them in the pipeline.",
      null,
      null
    ]);
  });

  it("starts at the employer form and ends at the partner's account", () => {
    expect(WALKTHROUGH_STEPS[0]).toContain("Employer Form");
    expect(WALKTHROUGH_STEPS[7]).toContain("partner's account");
  });

  it("labels the walkthrough as the Process, before its heading", () => {
    const element = build();
    const label = element.shadowRoot.querySelector("p.story-label");
    expect(label.textContent.trim()).toBe("Process");
    expect(label.nextElementSibling.tagName).toBe("H2");
  });

  it("draws only the walkthrough by default and for an unknown section", () => {
    [undefined, "", "nonsense"].forEach((value) => {
      const element = build(value);
      const sections = element.shadowRoot.querySelectorAll("section");
      expect(sections).toHaveLength(1);
      expect(sections[0].getAttribute("data-section")).toBe("walkthrough");
      document.body.removeChild(element);
    });
  });

  it("draws Context with the problem and the services, under its own jump mark", () => {
    const element = build("context");
    const sections = element.shadowRoot.querySelectorAll("section");
    expect(sections).toHaveLength(1);
    expect(sections[0].getAttribute("data-section")).toBe("context");
    expect(element.shadowRoot.querySelector("h2").textContent.trim()).toBe(
      "Context"
    );
    expect(text(element, "context-problem")).toBe(CONTEXT_PROBLEM);
    expect(text(element, "context-services")).toBe(CONTEXT_SERVICES);
    expect(element.shadowRoot.querySelector("ol")).toBeNull();
  });

  it("draws Approach with the hub's lead, under its own jump mark", () => {
    const element = build("approach");
    const section = element.shadowRoot.querySelector("section");
    expect(section.getAttribute("data-section")).toBe("approach");
    expect(element.shadowRoot.querySelector("h2").textContent.trim()).toBe(
      "Approach"
    );
    expect(text(element, "approach-hub")).toBe(APPROACH_HUB);
    expect(text(element, "approach-maps")).toBe(APPROACH_MAPS);
    expect(APPROACH_LEAD).toBe(`${APPROACH_HUB} ${APPROACH_MAPS}`);
    expect(section.getAttribute("aria-labelledby")).toBe(
      element.shadowRoot.querySelector("h2").id
    );
  });

  it("scans Approach by h3 subheadings that sit under its h2", () => {
    const element = build("approach");
    const section = element.shadowRoot.querySelector("section");
    const headings = [...section.querySelectorAll("h2, h3")];
    expect(headings.map((h) => h.tagName)).toEqual(["H2", "H3", "H3"]);
    expect(headings.slice(1).map((h) => h.textContent.trim())).toEqual([
      "What the Employer Hub does",
      "Where to see how it works"
    ]);
    const hub = section.querySelector('[data-id="approach-hub"]');
    const maps = section.querySelector('[data-id="approach-maps"]');
    expect(
      headings[1].compareDocumentPosition(hub) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    expect(
      headings[2].compareDocumentPosition(maps) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
  });

  it("draws no h3 in Context, Outcome or the walkthrough", () => {
    for (const name of ["context", "outcome", "walkthrough"]) {
      const element = build(name);
      expect(element.shadowRoot.querySelector("h3")).toBeNull();
    }
  });

  it("draws Outcome as what was proposed and claims no adoption or result", () => {
    const element = build("outcome");
    const section = element.shadowRoot.querySelector("section");
    expect(section.getAttribute("data-section")).toBe("outcome");
    expect(element.shadowRoot.querySelector("h2").textContent.trim()).toBe(
      "Outcome"
    );
    expect(text(element, "outcome-proposed")).toBe(OUTCOME_PROPOSED);
    expect(text(element, "outcome-design")).toBe(OUTCOME_DESIGN);
    expect(OUTCOME_PROPOSED).toContain("proposed");
    expect(OUTCOME_PROPOSED).toContain("no adoption or result");
  });

  it("offers the four sections the page places", () => {
    expect(SECTIONS).toEqual(["walkthrough", "context", "approach", "outcome"]);
  });

  it("answers a section jump for the section it draws and no other", () => {
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = jest.fn();
    try {
      const element = build("outcome");
      jumpTo("context");
      expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled();
      jumpTo("outcome");
      expect(Element.prototype.scrollIntoView).toHaveBeenCalledTimes(1);
      expect(element.shadowRoot.activeElement).toBe(
        element.shadowRoot.querySelector('[data-section="outcome"]')
      );
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });

  it("marks walkthrough and answers a section jump by scrolling to and focusing it", () => {
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = jest.fn();
    try {
      const element = build();
      const section = element.shadowRoot.querySelector(
        '[data-section="walkthrough"]'
      );
      expect(section).not.toBeNull();
      jumpTo("walkthrough");
      expect(Element.prototype.scrollIntoView).toHaveBeenCalledTimes(1);
      expect(element.shadowRoot.activeElement).toBe(section);
      document.body.removeChild(element);
      jumpTo("walkthrough");
      expect(Element.prototype.scrollIntoView).toHaveBeenCalledTimes(1);
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });
});
