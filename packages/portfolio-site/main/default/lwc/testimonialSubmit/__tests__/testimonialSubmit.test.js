/**
 * @description       : Unit tests for the testimonialSubmit review form. getFragments is a mocked
 *                      wire adapter fed with fragments read from the Testimonial_Fragment__mdt
 *                      records in source, and submitOwnTestimonial is a mocked imperative call.
 *                      The drift tests read the controller source so the form limits and
 *                      relationships cannot fall out of step with the server.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @Created           : 01/03/2026
 **/
import { readFileSync, readdirSync } from "fs";
import { join } from "path";
import { createElement } from "@lwc/engine-dom";
import TestimonialSubmit, {
  MAX_NAME_LENGTH,
  MAX_OWN_WORDS_LENGTH,
  RELATIONSHIPS,
  RATE_LIMITED_TEXT,
  VISIBLE_STARTERS,
  errorMessage,
  starterText,
  addStarter,
  removeStarter
} from "c/testimonialSubmit";
import getFragments from "@salesforce/apex/TestimonialController.getFragments";
import submitOwnTestimonial from "@salesforce/apex/TestimonialController.submitOwnTestimonial";

jest.mock(
  "@salesforce/apex/TestimonialController.submitOwnTestimonial",
  () => ({ default: jest.fn() }),
  { virtual: true }
);
jest.mock(
  "@salesforce/apex/TestimonialController.getFragments",
  () => {
    const { createApexTestWireAdapter } = require("@salesforce/sfdx-lwc-jest");
    return { default: createApexTestWireAdapter(jest.fn()) };
  },
  { virtual: true }
);

const DEFAULT_DIR = join(__dirname, "..", "..", "..");
const flushPromises = () => new Promise((resolve) => process.nextTick(resolve));

// The fragment records in source, shaped as getFragments returns them.
function sourceFragments() {
  const dir = join(DEFAULT_DIR, "customMetadata");
  return readdirSync(dir)
    .filter((f) => f.startsWith("Testimonial_Fragment."))
    .map((file) => {
      const xml = readFileSync(join(dir, file), "utf8");
      const value = (field) => {
        const match = xml.match(
          new RegExp(`<field>${field}</field>\\s*<value[^>]*>([^<]*)</value>`)
        );
        return match
          ? match[1].replace(/&apos;/g, "'").replace(/&amp;/g, "&")
          : null;
      };
      return {
        id: file
          .replace("Testimonial_Fragment.", "")
          .replace(".md-meta.xml", ""),
        vibe: value("Vibe__c"),
        slot: value("Slot__c"),
        text: value("Text__c"),
        sortOrder: Number(value("Sort_Order__c")),
        audience: value("Audience__c")
      };
    })
    .sort((a, b) =>
      `${a.vibe}${a.slot}${1000 + a.sortOrder}`.localeCompare(
        `${b.vibe}${b.slot}${1000 + b.sortOrder}`
      )
    );
}
const FRAGMENTS = sourceFragments();
const byId = (id) => FRAGMENTS.find((f) => f.id === id);

function createComponent() {
  const element = createElement("c-testimonial-submit", {
    is: TestimonialSubmit
  });
  document.body.appendChild(element);
  return element;
}

function q(element, selector) {
  return element.shadowRoot.querySelector(selector);
}

function qa(element, selector) {
  return [...element.shadowRoot.querySelectorAll(selector)];
}

async function setField(element, name, value) {
  const field = q(element, `[name="${name}"]`);
  field.value = value;
  field.dispatchEvent(new CustomEvent("input"));
  await flushPromises();
}

async function choose(element, name, value) {
  const radio = q(element, `input[name="${name}"][value="${value}"]`);
  radio.checked = true;
  radio.dispatchEvent(new CustomEvent("change"));
  await flushPromises();
}

async function ready() {
  const element = createComponent();
  getFragments.emit(FRAGMENTS);
  await flushPromises();
  return element;
}

async function fillValid(element) {
  await setField(element, "authorName", "  Ada Lovelace  ");
  await setField(element, "authorTitle", "  CTO  ");
  await choose(element, "relationship", "Peer");
  await setField(element, "ownWords", "  Ryan rebuilt our release process.  ");
}

async function submit(element) {
  q(element, "form").dispatchEvent(
    new CustomEvent("submit", { cancelable: true })
  );
  await flushPromises();
}

function starterButton(element, id) {
  return q(element, `button.chip[data-id="${id}"]`);
}

async function tap(element, id) {
  starterButton(element, id).click();
  await flushPromises();
}

const box = (element) => q(element, '[name="ownWords"]');
const status = (element) =>
  q(element, '[data-id="starter-status"]').textContent.trim();

describe("c-testimonial-submit", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    jest.clearAllMocks();
  });

  it("names an empty name when the box is left, and clears it once filled", async () => {
    const element = await ready();
    const name = q(element, '[name="authorName"]');
    name.dispatchEvent(new CustomEvent("blur"));
    await flushPromises();
    expect(name.getAttribute("aria-invalid")).toBe("true");
    expect(q(element, '[data-id="authorName-error"]')).not.toBeNull();
    await setField(element, "authorName", "Ada");
    expect(name.getAttribute("aria-invalid")).toBeNull();
    expect(q(element, '[data-id="authorName-error"]')).toBeNull();
    expect(submitOwnTestimonial).not.toHaveBeenCalled();
  });

  it("draws its box, heading and fields from the shared styles", async () => {
    const element = await ready();
    expect(q(element, "section").classList.contains("pf-panel")).toBe(true);
    expect(q(element, "h2").classList.contains("section-heading-panel")).toBe(
      true
    );
    const fields = element.shadowRoot.querySelectorAll(
      "form input[type='text']:not([tabindex='-1']), form textarea"
    );
    expect(fields.length).toBe(3);
    fields.forEach((field) => {
      expect(field.classList.contains("nc-control")).toBe(true);
    });
  });

  it("has one review box and no sentence builder, mode toggle or switch", async () => {
    const element = await ready();
    expect(qa(element, "textarea")).toHaveLength(1);
    expect(q(element, "select")).toBeNull();
    expect(q(element, '[data-id="sentence"]')).toBeNull();
    expect(q(element, '[data-id="mode-own"]')).toBeNull();
    expect(q(element, '[data-id="mode-builder"]')).toBeNull();
    expect(q(element, '[role="switch"]')).toBeNull();
    expect(q(element, '[name="note"]')).toBeNull();
    expect(box(element).getAttribute("maxlength")).toBe(
      String(MAX_OWN_WORDS_LENGTH)
    );
  });

  it("asks how the visitor knows me as five radios in one group", async () => {
    const element = await ready();
    const group = q(element, '[data-id="relationship-group"]');
    expect(group.tagName).toBe("FIELDSET");
    expect(group.querySelector("legend").textContent.trim()).toBe(
      "How do you know me?"
    );
    expect(
      [...group.querySelectorAll("input[type='radio']")].map((r) => r.value)
    ).toEqual(RELATIONSHIPS);
    expect(
      [...group.querySelectorAll(".seg-face")].map((s) => s.textContent.trim())
    ).toEqual(["Manager", "Peer", "Client", "Recruiter", "Fan or visitor"]);
  });

  it("offers Professional and Casual as radios and starts on Professional", async () => {
    const element = await ready();
    const radios = qa(element, 'input[name="vibeMode"]');
    expect(radios.map((r) => r.value)).toEqual(["Professional", "Casual"]);
    expect(radios.map((r) => r.checked)).toEqual([true, false]);
  });

  describe("starters", () => {
    it("shows the Professional starters first, strengths and outcomes taking turns", async () => {
      const element = await ready();
      const shown = qa(element, "button.chip").map((b) =>
        b.textContent.replace("✓", "").trim()
      );
      const strengths = FRAGMENTS.filter(
        (f) => f.vibe === "Professional" && f.slot === "Strength"
      );
      const outcomes = FRAGMENTS.filter(
        (f) =>
          f.vibe === "Professional" &&
          f.slot === "Outcome" &&
          f.audience === "Anyone"
      );
      // Before a relationship is chosen the audience filter is off, so every outcome shows.
      const allOutcomes = FRAGMENTS.filter(
        (f) => f.vibe === "Professional" && f.slot === "Outcome"
      );
      expect(shown).toHaveLength(strengths.length + allOutcomes.length);
      expect(shown.slice(0, 4)).toEqual([
        strengths[0].text,
        allOutcomes[0].text,
        strengths[1].text,
        allOutcomes[1].text
      ]);
      expect(outcomes.length).toBeLessThan(allOutcomes.length);
    });

    it("folds all but six behind More starters and keeps the folded text in the page", async () => {
      const element = await ready();
      const more = q(element, '[data-id="more-starters"]');
      expect(more.getAttribute("hidden")).toBe("until-found");
      expect(more.querySelectorAll("button.chip").length).toBeGreaterThan(0);
      const visible = qa(element, "button.chip").filter(
        (b) => !more.contains(b)
      );
      expect(visible).toHaveLength(VISIBLE_STARTERS);
      const button = q(element, '[data-id="more-button"]');
      expect(button.getAttribute("aria-expanded")).toBe("false");
      expect(button.textContent.trim()).toBe("More starters");
      button.click();
      await flushPromises();
      expect(more.hasAttribute("hidden")).toBe(false);
      expect(button.getAttribute("aria-expanded")).toBe("true");
      expect(button.textContent.trim()).toBe("Fewer starters");
    });

    it("every starter is a real button with aria-pressed", async () => {
      const element = await ready();
      const chips = qa(element, "button.chip");
      expect(chips.length).toBeGreaterThan(6);
      chips.forEach((chip) => {
        expect(chip.getAttribute("type")).toBe("button");
        expect(chip.getAttribute("aria-pressed")).toBe("false");
      });
    });

    it("says in a line that starters are only a start", async () => {
      const element = await ready();
      expect(q(element, ".starters").textContent).toContain(
        "Starters are only a start. Change them, add to them or delete them."
      );
    });

    it("a starter adds its text to the box, with my name before a strength", async () => {
      const element = await ready();
      await tap(element, "Professional_Strength_01");
      expect(box(element).value).toBe("Ryan explains the complex simply.");
      expect(
        starterButton(element, "Professional_Strength_01").getAttribute(
          "aria-pressed"
        )
      ).toBe("true");
    });

    it("an outcome starter adds its sentence as it is", async () => {
      const element = await ready();
      await tap(element, "Professional_Outcome_01");
      expect(box(element).value).toBe(byId("Professional_Outcome_01").text);
    });

    it("a second starter joins the first with one space", async () => {
      const element = await ready();
      await tap(element, "Professional_Strength_01");
      await tap(element, "Professional_Outcome_01");
      expect(box(element).value).toBe(
        `${starterText(byId("Professional_Strength_01"))} ${
          byId("Professional_Outcome_01").text
        }`
      );
    });

    it("editing after a starter is kept, and the next starter adds to the edit", async () => {
      const element = await ready();
      await tap(element, "Professional_Strength_01");
      await setField(element, "ownWords", "Ryan truly explains things well.");
      expect(box(element).value).toBe("Ryan truly explains things well.");
      await tap(element, "Professional_Outcome_01");
      expect(box(element).value).toBe(
        `Ryan truly explains things well. ${byId("Professional_Outcome_01").text}`
      );
      // The edit means the first starter's text is no longer there, so it reads as not pressed.
      expect(
        starterButton(element, "Professional_Strength_01").getAttribute(
          "aria-pressed"
        )
      ).toBe("false");
    });

    it("tapping a pressed starter takes its text out and leaves the rest", async () => {
      const element = await ready();
      await tap(element, "Professional_Strength_01");
      await setField(
        element,
        "ownWords",
        `${box(element).value} It was a big help.`
      );
      await tap(element, "Professional_Strength_01");
      expect(box(element).value).toBe("It was a big help.");
      expect(
        starterButton(element, "Professional_Strength_01").getAttribute(
          "aria-pressed"
        )
      ).toBe("false");
      expect(status(element)).toBe("Removed from your review.");
    });

    it("announces an added starter and moves focus into the box with the cursor at the end", async () => {
      const element = await ready();
      expect(status(element)).toBe("");
      await tap(element, "Professional_Strength_01");
      expect(status(element)).toBe("Added to your review.");
      expect(
        q(element, '[data-id="starter-status"]').getAttribute("aria-live")
      ).toBe("polite");
      const field = box(element);
      expect(element.shadowRoot.activeElement).toBe(field);
      expect(field.selectionStart).toBe(field.value.length);
      expect(field.selectionEnd).toBe(field.value.length);
    });

    it("does not add a starter that would pass the limit, and says so", async () => {
      const element = await ready();
      await setField(element, "ownWords", "x".repeat(MAX_OWN_WORDS_LENGTH - 5));
      await tap(element, "Professional_Strength_01");
      expect(box(element).value).toBe("x".repeat(MAX_OWN_WORDS_LENGTH - 5));
      expect(status(element)).toBe(
        `That starter does not fit. Your review can hold ${MAX_OWN_WORDS_LENGTH} characters.`
      );
    });

    it("Casual shows the Casual starters, keeps the words in the box and announces the change", async () => {
      const element = await ready();
      await tap(element, "Professional_Strength_01");
      await choose(element, "vibeMode", "Casual");
      expect(starterButton(element, "Casual_Strength_09")).not.toBeNull();
      expect(starterButton(element, "Professional_Strength_01")).toBeNull();
      expect(
        qa(element, "button.chip").some((b) =>
          b.textContent.includes("is the GOAT")
        )
      ).toBe(true);
      expect(box(element).value).toBe("Ryan explains the complex simply.");
      expect(status(element)).toBe("Casual starters are showing.");
      await choose(element, "vibeMode", "Professional");
      expect(status(element)).toBe("Professional starters are showing.");
    });

    it("a Recruiter or a Fan sees only the outcomes anyone could say", async () => {
      const element = await ready();
      const outcomeIds = () =>
        qa(element, "button.chip")
          .map((b) => b.dataset.id)
          .filter((id) => id.includes("Outcome"));
      expect(outcomeIds()).toHaveLength(8);
      await choose(element, "relationship", "Peer");
      expect(outcomeIds()).toHaveLength(8);
      await choose(element, "relationship", "Recruiter");
      const anyone = FRAGMENTS.filter(
        (f) =>
          f.vibe === "Professional" &&
          f.slot === "Outcome" &&
          f.audience === "Anyone"
      ).map((f) => f.id);
      expect(outcomeIds()).toEqual(anyone);
      await choose(element, "relationship", "Fan");
      expect(outcomeIds()).toEqual(anyone);
    });

    it("turns every starter off while the form is paused", async () => {
      const element = createComponent();
      getFragments.emit(FRAGMENTS);
      element.paused = true;
      await flushPromises();
      qa(element, "button.chip").forEach((chip) =>
        expect(chip.disabled).toBe(true)
      );
      expect(q(element, '[data-id="more-button"]').disabled).toBe(true);
    });

    it("still takes a review when the starters cannot load", async () => {
      submitOwnTestimonial.mockResolvedValue("a0B000000000010AAA");
      const element = createComponent();
      getFragments.error();
      await flushPromises();
      expect(q(element, '[data-id="load-note"]').textContent.trim()).toBe(
        "Starters could not load. You can still write your review."
      );
      expect(
        q(element, '[data-id="load-note"]').getAttribute("role")
      ).toBeNull();
      expect(qa(element, "button.chip")).toHaveLength(0);
      await fillValid(element);
      await submit(element);
      expect(submitOwnTestimonial).toHaveBeenCalledTimes(1);
      expect(q(element, '[data-id="success"]')).not.toBeNull();
    });
  });

  describe("the starter helpers", () => {
    it("starterText puts my name before a strength and leaves an outcome alone", () => {
      expect(starterText({ slot: "Strength", text: "is the GOAT" })).toBe(
        "Ryan is the GOAT."
      );
      expect(starterText({ slot: "Outcome", text: "Instant fan." })).toBe(
        "Instant fan."
      );
    });

    it("addStarter joins with one space and never doubles one", () => {
      expect(addStarter("", "A.")).toBe("A.");
      expect(addStarter("First.", "A.")).toBe("First. A.");
      expect(addStarter("First. ", "A.")).toBe("First. A.");
    });

    it("removeStarter takes out the text and the space that joined it", () => {
      expect(removeStarter("First. A. Last.", "A.")).toBe("First. Last.");
      expect(removeStarter("A. Last.", "A.")).toBe("Last.");
      expect(removeStarter("First. A.", "A.")).toBe("First.");
      expect(removeStarter("Nothing here.", "A.")).toBe("Nothing here.");
    });
  });

  describe("sending", () => {
    it("keeps submit enabled and answers an invalid send with a message and focus", async () => {
      const element = await ready();
      const button = q(element, '[data-id="submit"]');
      expect(button.disabled).toBe(false);

      await submit(element);
      expect(submitOwnTestimonial).not.toHaveBeenCalled();
      const text = (name) =>
        q(element, `[data-id="${name}-error"]`).textContent.trim();
      expect(text("authorName")).toBe("Enter your name.");
      expect(text("relationship")).toBe("Choose how you know me.");
      expect(text("ownWords")).toBe("Write your review.");
      expect(
        q(element, '[name="authorName"]').getAttribute("aria-invalid")
      ).toBe("true");
      // The box is described by its count and its error, ids rewritten by the engine.
      expect(
        q(element, '[name="authorName"]')
          .getAttribute("aria-describedby")
          .split(" ")
          .map((id) => id.replace(/-\d+$/, ""))
      ).toEqual(["authorName-count", "authorName-error"]);
      expect(element.shadowRoot.activeElement).toBe(
        q(element, '[name="authorName"]')
      );

      // A message goes as soon as its field is touched, and focus goes to the next one.
      await setField(element, "authorName", "Ada");
      expect(q(element, '[data-id="authorName-error"]')).toBeNull();
      await submit(element);
      expect(element.shadowRoot.activeElement).toBe(
        q(element, 'input[name="relationship"]')
      );

      await choose(element, "relationship", "Peer");
      await setField(element, "authorName", "x".repeat(MAX_NAME_LENGTH + 1));
      await submit(element);
      expect(text("authorName")).toBe("Use 80 characters or fewer.");
      await setField(element, "authorName", "Ada");
      await setField(element, "authorTitle", "t".repeat(101));
      await submit(element);
      expect(text("authorTitle")).toBe("Use 100 characters or fewer.");
      await setField(element, "authorTitle", "");
      await setField(element, "ownWords", "n".repeat(MAX_OWN_WORDS_LENGTH + 1));
      await submit(element);
      expect(text("ownWords")).toBe(
        `Use ${MAX_OWN_WORDS_LENGTH} characters or fewer.`
      );
      expect(submitOwnTestimonial).not.toHaveBeenCalled();
    });

    it("a review of only starter text is sent, the approval step is the check", async () => {
      submitOwnTestimonial.mockResolvedValue("a0B000000000011AAA");
      const element = await ready();
      await setField(element, "authorName", "Ada");
      await choose(element, "relationship", "Client");
      await tap(element, "Professional_Strength_01");
      await submit(element);
      expect(submitOwnTestimonial).toHaveBeenCalledTimes(1);
      expect(submitOwnTestimonial.mock.calls[0][0].ownWords).toBe(
        "Ryan explains the complex simply."
      );
    });

    it("sends only the box text, the trimmed arguments, tone and relationship, then shows success", async () => {
      submitOwnTestimonial.mockResolvedValue("a0B000000000001AAA");
      const element = await ready();
      await fillValid(element);
      await tap(element, "Professional_Outcome_01");
      await setField(
        element,
        "ownWords",
        "  Ryan rebuilt our release process, and then some.  "
      );

      await submit(element);
      await flushPromises();

      expect(submitOwnTestimonial).toHaveBeenCalledTimes(1);
      const args = submitOwnTestimonial.mock.calls[0][0];
      expect(args).toEqual({
        authorName: "Ada Lovelace",
        authorTitle: "CTO",
        relationship: "Peer",
        vibeMode: "Professional",
        ownWords: "Ryan rebuilt our release process, and then some.",
        website: null,
        elapsedMs: expect.any(Number)
      });
      // No fragment id, outcome or note travels, so the starters leave no trace but the words.
      expect(Object.keys(args)).not.toContain("strengthId");
      expect(Object.keys(args)).not.toContain("outcomeId");
      expect(Object.keys(args)).not.toContain("note");
      expect(JSON.stringify(args)).not.toContain("Professional_Outcome_01");
      const success = q(element, '[data-id="success"]');
      const paragraphs = [...success.querySelectorAll("p")].map((p) =>
        p.textContent.trim()
      );
      expect(paragraphs).toEqual([
        "Thank you.",
        "Your review was received and will appear once it is approved."
      ]);
      expect(success.getAttribute("tabindex")).toBe("-1");
      expect(element.shadowRoot.activeElement).toBe(success);
      expect(q(element, '[data-id="error"]')).toBeNull();
      // The form leaves the page, so nothing of it is left to resend.
      expect(q(element, "form")).toBeNull();
    });

    it("sends a blank title as null and the Casual tone when chosen", async () => {
      submitOwnTestimonial.mockResolvedValue("a0B000000000002AAA");
      const element = await ready();
      await choose(element, "vibeMode", "Casual");
      await setField(element, "authorName", "Grace");
      await setField(element, "authorTitle", "   ");
      await choose(element, "relationship", "Fan");
      await tap(element, "Casual_Strength_09");

      await submit(element);
      await flushPromises();

      const args = submitOwnTestimonial.mock.calls[0][0];
      expect(args.authorTitle).toBeNull();
      expect(args.vibeMode).toBe("Casual");
      expect(args.relationship).toBe("Fan");
      expect(args.ownWords).toBe("Ryan is the GOAT.");
    });

    it("sends the honeypot when something filled it", async () => {
      submitOwnTestimonial.mockResolvedValue(null);
      const element = await ready();
      await fillValid(element);
      await setField(element, "website", "https://spam.example");
      await submit(element);
      expect(submitOwnTestimonial.mock.calls[0][0].website).toBe(
        "https://spam.example"
      );
    });

    it("sends the time on page", async () => {
      submitOwnTestimonial.mockResolvedValue(null);
      const element = await ready();
      await fillValid(element);
      await submit(element);
      expect(
        submitOwnTestimonial.mock.calls[0][0].elapsedMs
      ).toBeGreaterThanOrEqual(0);
    });

    it("hides the honeypot from people and assistive technology", async () => {
      const element = await ready();
      const trap = q(element, ".trap");
      expect(trap.getAttribute("aria-hidden")).toBe("true");
      expect(trap.querySelector("input").getAttribute("tabindex")).toBe("-1");
    });

    it("shows the server's rate-limit message and keeps the input", async () => {
      submitOwnTestimonial.mockRejectedValue({
        body: { message: "Too many submissions. Try again in a minute." }
      });
      const element = await ready();
      await fillValid(element);

      await submit(element);
      await flushPromises();

      const error = q(element, '[data-id="error"]');
      expect(error.textContent.trim()).toBe(
        "Too many submissions. Try again in a minute."
      );
      expect(error.getAttribute("role")).toBe("alert");
      expect(q(element, '[data-id="success"]')).toBeNull();
      expect(q(element, '[name="authorName"]').value).toBe("  Ada Lovelace  ");
      expect(box(element).value).toBe("  Ryan rebuilt our release process.  ");
      expect(q(element, '[data-id="submit"]').disabled).toBe(false);
    });

    it("falls back to a readable message when the error has no body", () => {
      expect(errorMessage(new Error("network"))).toBe(
        "Your testimonial could not be saved. Try again later."
      );
      expect(errorMessage({ body: [{ message: "a" }, { message: "b" }] })).toBe(
        "a, b"
      );
    });
  });

  describe("the review box", () => {
    it("counts the review against its limit and warns near it", async () => {
      const element = await ready();
      const count = () => q(element, '[data-id="ownWords-count"]');
      expect(count().textContent.trim()).toBe(
        `0 of ${MAX_OWN_WORDS_LENGTH} characters`
      );
      await setField(element, "ownWords", "x".repeat(MAX_OWN_WORDS_LENGTH - 5));
      expect(count().textContent.trim()).toBe(
        `${MAX_OWN_WORDS_LENGTH - 5} of ${MAX_OWN_WORDS_LENGTH} characters, 5 left`
      );
      expect(count().classList.contains("field-limit_near")).toBe(true);
    });

    it("the count follows a starter that was tapped", async () => {
      const element = await ready();
      await tap(element, "Professional_Strength_01");
      const length = "Ryan explains the complex simply.".length;
      expect(
        q(element, '[data-id="ownWords-count"]').textContent.trim()
      ).toContain(`${length} of ${MAX_OWN_WORDS_LENGTH} characters`);
    });

    it("sets the native length limits", async () => {
      const element = await ready();
      expect(q(element, '[name="authorName"]').maxLength).toBe(80);
      expect(q(element, '[name="authorTitle"]').maxLength).toBe(100);
      expect(box(element).maxLength).toBe(255);
    });
  });

  it("mirrors the limits and relationships in TestimonialController", () => {
    const source = readFileSync(
      join(DEFAULT_DIR, "classes", "TestimonialController.cls"),
      "utf8"
    );
    expect(source).toMatch(
      new RegExp(`MAX_AUTHOR_NAME_LENGTH = ${MAX_NAME_LENGTH};`)
    );
    expect(source).toMatch(/MAX_OWN_WORDS_LENGTH = MAX_CONTEXT_LENGTH;/);
    expect(source).toMatch(
      new RegExp(`MAX_CONTEXT_LENGTH = ${MAX_OWN_WORDS_LENGTH};`)
    );
    const block = source.match(/RELATIONSHIPS = new Set<String>\{([^}]*)\}/)[1];
    const serverValues = block.match(/'([^']+)'/g).map((v) => v.slice(1, -1));
    expect(serverValues).toEqual(RELATIONSHIPS);
  });

  it("uses the fragment lists from the content drafts", () => {
    expect(FRAGMENTS).toHaveLength(36);
    const count = (vibe, slot) =>
      FRAGMENTS.filter((f) => f.vibe === vibe && f.slot === slot).length;
    expect(count("Professional", "Strength")).toBe(10);
    expect(count("Professional", "Outcome")).toBe(8);
    expect(count("Casual", "Strength")).toBe(10);
    expect(count("Casual", "Outcome")).toBe(8);
    for (const f of FRAGMENTS) {
      expect(f.text).not.toMatch(/\b(they|them|their|he|him|his)\b/i);
    }
  });

  it("mirrors the rate limit message in TestimonialController", () => {
    const source = readFileSync(
      join(DEFAULT_DIR, "classes", "TestimonialController.cls"),
      "utf8"
    );
    expect(source).toContain(`RATE_LIMITED_MESSAGE = '${RATE_LIMITED_TEXT}';`);
  });

  it("stops the thank you fade under reduce motion", () => {
    const css = readFileSync(
      join(__dirname, "..", "testimonialSubmit.css"),
      "utf8"
    );
    expect(css).toMatch(
      /@media \(prefers-reduced-motion: reduce\)\s*\{\s*\.thanks\s*\{\s*animation: none/
    );
  });

  describe("for a screen reader", () => {
    it("moves focus only once the first invalid field shows its error", async () => {
      const element = await ready();
      const field = q(element, '[name="authorName"]');
      const seen = [];
      const focus = field.focus.bind(field);
      field.focus = () => {
        seen.push({
          invalid: field.getAttribute("aria-invalid"),
          error: q(element, '[data-id="authorName-error"]')
        });
        focus();
      };
      await submit(element);
      expect(seen).toHaveLength(1);
      expect(seen[0].invalid).toBe("true");
      expect(seen[0].error.textContent.trim()).toBe("Enter your name.");
      expect(element.shadowRoot.activeElement).toBe(field);

      // A second send with the same message renders nothing new and still moves focus.
      q(element, '[data-id="submit"]').focus();
      await submit(element);
      expect(seen).toHaveLength(2);
      expect(element.shadowRoot.activeElement).toBe(field);
    });

    it("keeps the submit button focusable while sending and after a refusal", async () => {
      let refuse;
      submitOwnTestimonial.mockReturnValue(
        new Promise((resolve, reject) => {
          refuse = reject;
        })
      );
      const element = await ready();
      await fillValid(element);
      const button = q(element, '[data-id="submit"]');
      button.focus();
      await submit(element);

      expect(button.textContent.trim()).toBe("Sending");
      expect(button.disabled).toBe(false);
      expect(button.getAttribute("aria-disabled")).toBe("true");
      expect(element.shadowRoot.activeElement).toBe(button);
      await submit(element);
      expect(submitOwnTestimonial).toHaveBeenCalledTimes(1);

      refuse({ body: { message: RATE_LIMITED_TEXT } });
      await flushPromises();
      expect(q(element, '[data-id="error"]').textContent.trim()).toBe(
        RATE_LIMITED_TEXT
      );
      expect(button.getAttribute("aria-disabled")).toBeNull();
      expect(element.shadowRoot.activeElement).toBe(button);
    });

    it("puts the paused note before the first field and describes the form with it", async () => {
      const element = createComponent();
      getFragments.emit(FRAGMENTS);
      element.paused = true;
      await flushPromises();
      const note = q(element, '[data-id="paused-note"]');
      const form = q(element, "form");
      expect(form.firstElementChild).toBe(note);
      expect(
        note.compareDocumentPosition(q(element, '[name="authorName"]')) &
          Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy();
      expect(form.getAttribute("aria-describedby")).toBe(note.id);
      expect(note.id).toMatch(/^paused-note/);
    });

    it("gives a live form no description", async () => {
      const element = await ready();
      expect(q(element, "form").hasAttribute("aria-describedby")).toBe(false);
    });
  });

  describe("analytics", () => {
    beforeEach(() => {
      window.gtag = jest.fn();
    });

    afterEach(() => {
      delete window.gtag;
    });

    function sentParams() {
      return window.gtag.mock.calls
        .filter((call) => call[1] === "testimonial_submitted")
        .map((call) => call[2]);
    }

    it("sends the tone and accepted, and nothing the visitor typed or chose", async () => {
      submitOwnTestimonial.mockResolvedValue(undefined);
      const element = await ready();
      await fillValid(element);
      await submit(element);
      await flushPromises();

      expect(sentParams()).toEqual([
        { vibe: "Professional", outcome: "accepted" }
      ]);
      const everything = JSON.stringify(window.gtag.mock.calls);
      for (const typed of ["Ada", "CTO", "Peer", "release process"]) {
        expect(everything).not.toContain(typed);
      }
    });

    it("sends the Casual tone when it is chosen", async () => {
      submitOwnTestimonial.mockResolvedValue(undefined);
      const element = await ready();
      await choose(element, "vibeMode", "Casual");
      await fillValid(element);
      await submit(element);
      await flushPromises();
      expect(sentParams()).toEqual([{ vibe: "Casual", outcome: "accepted" }]);
    });

    it("sends rate_limited for the rate limit and invalid for other refusals", async () => {
      submitOwnTestimonial.mockRejectedValueOnce({
        body: { message: RATE_LIMITED_TEXT }
      });
      const element = await ready();
      await fillValid(element);
      await submit(element);
      await flushPromises();

      submitOwnTestimonial.mockRejectedValueOnce({
        body: { message: "Choose how you know me." }
      });
      await submit(element);
      await flushPromises();

      expect(sentParams()).toEqual([
        { vibe: "Professional", outcome: "rate_limited" },
        { vibe: "Professional", outcome: "invalid" }
      ]);
    });

    it("sends nothing while the form is not valid", async () => {
      const element = await ready();
      await submit(element);
      await flushPromises();
      expect(submitOwnTestimonial).not.toHaveBeenCalled();
      expect(sentParams()).toEqual([]);
    });
  });

  describe("while paused on the static build", () => {
    const LINKS = [
      { label: "LinkedIn", url: "https://www.linkedin.com/in/x" },
      { label: "Bad", url: "http://example.com/plain" }
    ];

    async function paused() {
      const element = createComponent();
      getFragments.emit(FRAGMENTS);
      element.pausedLinks = LINKS;
      element.paused = true;
      await flushPromises();
      return element;
    }

    it("turns every control off", async () => {
      const element = await paused();
      const controls = element.shadowRoot.querySelectorAll(
        "input, textarea, select, button"
      );
      expect(controls.length).toBeGreaterThan(5);
      controls.forEach((control) => expect(control.disabled).toBe(true));
    });

    it("shows one note with the https links only", async () => {
      const element = await paused();
      const note = q(element, '[data-id="paused-note"]');
      expect(q(element, ".paused-text").textContent.trim()).toBe(
        "This form opens at launch. Until then, you can reach me here."
      );
      const anchors = [...note.querySelectorAll("a")];
      expect(anchors.map((a) => a.textContent)).toEqual(["LinkedIn"]);
      expect(anchors[0].getAttribute("href")).toBe(
        "https://www.linkedin.com/in/x"
      );
    });

    it("sends nothing when the form is submitted", async () => {
      const element = await paused();
      await submit(element);
      expect(submitOwnTestimonial).not.toHaveBeenCalled();
      expect(q(element, '[data-id="success"]')).toBeNull();
    });

    it("shows no note and leaves controls on when live", async () => {
      const element = await ready();
      expect(q(element, '[data-id="paused-note"]')).toBeNull();
      expect(q(element, '[data-id="submit"]').disabled).toBe(false);
      expect(q(element, '[name="authorName"]').disabled).toBe(false);
    });
  });
});
