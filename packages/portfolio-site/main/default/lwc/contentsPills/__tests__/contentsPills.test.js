/**
 * @description       : Tests for c/contentsPills: the pills drawn from the view property, the
 *                      jump each pill asks for, the phone control, and the jump that waits for the
 *                      phone list to close so the section lands under the header.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @trailhead         : https://www.salesforce.com/trailblazer/rbumstead
 * @Created           : 12/07/2026
 **/
import { readFileSync } from "fs";
import { join } from "path";
import { createElement } from "@lwc/engine-dom";
import ContentsPills, { toPills } from "c/contentsPills";
import { SECTION_JUMP_EVENT } from "c/sectionJump";

const CONTENTS =
  "Case studies=case-studies|Experience=experience|Get in touch=contact";

function mount(contents = CONTENTS) {
  const element = createElement("c-contents-pills", { is: ContentsPills });
  element.contents = contents;
  document.body.appendChild(element);
  return element;
}

const qa = (element, selector) =>
  Array.from(element.shadowRoot.querySelectorAll(selector));
const text = (node) => node.textContent.replace(/\s+/g, " ").trim();

function listen() {
  const heard = [];
  const listener = (event) => heard.push(event.detail.section);
  document.addEventListener(SECTION_JUMP_EVENT, listener);
  return {
    heard,
    stop: () => document.removeEventListener(SECTION_JUMP_EVENT, listener)
  };
}

describe("c-contents-pills", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
  });

  it("draws a button per pill, in order, inside a labelled nav", () => {
    const element = mount();
    const nav = element.shadowRoot.querySelector("nav");
    expect(nav.getAttribute("aria-label")).toBe("On this page");
    const pills = qa(element, '[data-id="contents-pill"]');
    expect(pills.map(text)).toEqual([
      "Case studies",
      "Experience",
      "Get in touch"
    ]);
    pills.forEach((pill) => expect(pill.tagName).toBe("BUTTON"));
    expect(pills.map((pill) => pill.dataset.slug)).toEqual([
      "case-studies",
      "experience",
      "contact"
    ]);
  });

  it.each([null, "", "   ", "No section here", "=orphan|Label="])(
    "draws nothing for the contents %p",
    (contents) => {
      const element = mount(contents);
      expect(element.shadowRoot.querySelector("nav")).toBeNull();
    }
  );

  it("asks for the section straight away when the list is not folded", () => {
    const element = mount();
    const { heard, stop } = listen();
    qa(element, '[data-id="contents-pill"]')[1].click();
    stop();
    expect(heard).toEqual(["experience"]);
  });

  it("opens and closes the list from one control on a phone", async () => {
    const element = mount();
    const toggle = element.shadowRoot.querySelector(
      '[data-id="contents-toggle"]'
    );
    const list = element.shadowRoot.querySelector(".contents");
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(toggle.getAttribute("aria-controls")).toBe(list.id);
    expect(text(toggle)).toBe("On this page");
    toggle.click();
    await Promise.resolve();
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(text(toggle)).toBe("Hide contents");
    expect(list.classList.contains("contents-open")).toBe(true);
    toggle.click();
    await Promise.resolve();
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
  });

  it("closes the open list first and asks for the section after that render", async () => {
    const element = mount();
    element.shadowRoot.querySelector('[data-id="contents-toggle"]').click();
    await Promise.resolve();
    const list = element.shadowRoot.querySelector(".contents");
    const { heard, stop } = listen();
    qa(element, '[data-id="contents-pill"]')[2].click();
    // The jump waits for the render that closes the list.
    expect(heard).toEqual([]);
    await Promise.resolve();
    stop();
    expect(list.classList.contains("contents-open")).toBe(false);
    expect(heard).toEqual(["contact"]);
  });

  it("closes the open list on Escape and puts focus back on its control", async () => {
    const element = mount();
    const toggle = element.shadowRoot.querySelector(
      '[data-id="contents-toggle"]'
    );
    toggle.click();
    await Promise.resolve();
    const pill = qa(element, '[data-id="contents-pill"]')[1];
    pill.focus();
    const event = new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      composed: true,
      cancelable: true
    });
    pill.dispatchEvent(event);
    await Promise.resolve();
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(element.shadowRoot.activeElement).toBe(toggle);
    expect(event.defaultPrevented).toBe(true);
    expect(toggle.getAttribute("aria-controls")).toBe(
      element.shadowRoot.querySelector(".contents").id
    );
  });

  it("leaves Escape alone when the list is closed", async () => {
    const element = mount();
    const toggle = element.shadowRoot.querySelector(
      '[data-id="contents-toggle"]'
    );
    const outer = jest.fn();
    document.addEventListener("keydown", outer);
    toggle.focus();
    const event = new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      composed: true,
      cancelable: true
    });
    toggle.dispatchEvent(event);
    await Promise.resolve();
    document.removeEventListener("keydown", outer);
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(event.defaultPrevented).toBe(false);
    expect(outer).toHaveBeenCalledTimes(1);
    expect(text(toggle)).toBe("On this page");
  });
});

describe("toPills", () => {
  it("splits at the first equals sign and drops a part missing either side", () => {
    expect(
      toPills(" A = a | Plain | =x | B= | C=c=d |  ").map(
        ({ label, slug }) => ({ label, slug })
      )
    ).toEqual([
      { label: "A", slug: "a" },
      { label: "C", slug: "c=d" }
    ]);
    expect(toPills(undefined)).toEqual([]);
    expect(toPills(42)).toEqual([]);
  });

  it("keys each pill by its position", () => {
    expect(toPills("A=a|B=b").map((pill) => pill.key)).toEqual([
      "pill-0",
      "pill-1"
    ]);
  });
});

describe("contentsPills.css", () => {
  const css = readFileSync(
    join(__dirname, "..", "contentsPills.css"),
    "utf8"
  ).replace(/\/\*[\s\S]*?\*\//g, "");

  it("uses tokens for colour and no literal colour", () => {
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(css).not.toMatch(/\brgba?\(/);
  });

  it("keeps every control at least 44 px tall and shows a focus ring", () => {
    expect(css.match(/min-height:\s*44px/g).length).toBe(2);
    expect(css).toMatch(/\.toc-pill:focus-visible/);
    expect(css).toMatch(/\.toc-toggle:focus-visible/);
    // Its edge has to show on the dark page, or the control reads as bold text.
    expect(css).toMatch(
      /\.toc-toggle \{[^}]*border: 1px solid var\(--pf-muted\)/
    );
  });

  it("folds the list behind the control under 768 px", () => {
    expect(css).toMatch(
      /@media \(max-width: 767\.98px\)[\s\S]*\.toc-toggle[\s\S]*display: inline-flex[\s\S]*\.contents[\s\S]*display: none/
    );
  });
});
