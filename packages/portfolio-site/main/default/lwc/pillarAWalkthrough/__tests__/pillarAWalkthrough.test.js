/**
 * @description       : Unit tests for pillarAWalkthrough.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @Created           : 10/26/2026
 **/
import { createElement } from "@lwc/engine-dom";
import PillarAWalkthrough, {
  STEP_OUTCOMES,
  WALKTHROUGH_STEPS
} from "c/pillarAWalkthrough";
import { jumpTo } from "c/sectionJump";

jest.mock(
  "c/motionPreference",
  () => ({ scrollBehavior: jest.fn(() => "auto") }),
  { virtual: true }
);

function build() {
  const element = createElement("c-pillar-a-walkthrough", {
    is: PillarAWalkthrough
  });
  document.body.appendChild(element);
  return element;
}

describe("c-pillar-a-walkthrough", () => {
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
    expect(drawn).toEqual(
      STEP_OUTCOMES.map((line) => (line ? `Why it matters: ${line}` : null))
    );
    expect(STEP_OUTCOMES).toEqual([
      null,
      "Designed so each partner has one home, where departments see each other's work with that partner.",
      "Designed so the case records the service, and the employer's industry decides the queue.",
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
