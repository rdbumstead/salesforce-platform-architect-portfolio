/**
 * @description       : Unit tests for the testimonialSubmit sentence builder.
 *                      getFragments is a mocked wire adapter fed with fragments read from the
 *                      Testimonial_Fragment__mdt records in source, and submitTestimonial is a
 *                      mocked imperative call. The drift tests read the controller source so the
 *                      form limits and relationships cannot fall out of step with the server.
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
  MAX_NOTE_LENGTH,
  MAX_OWN_WORDS_LENGTH,
  RELATIONSHIPS,
  RATE_LIMITED_TEXT,
  errorMessage,
  composeSentence
} from "c/testimonialSubmit";
import getFragments from "@salesforce/apex/TestimonialController.getFragments";
import submitTestimonial from "@salesforce/apex/TestimonialController.submitTestimonial";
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
jest.mock(
  "@salesforce/apex/TestimonialController.submitTestimonial",
  () => ({ default: jest.fn() }),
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

function optionValues(element, name) {
  return [
    ...element.shadowRoot.querySelectorAll(`[name="${name}"] option`)
  ].map((o) => o.value);
}

function optionTexts(element, name) {
  return [...element.shadowRoot.querySelectorAll(`[name="${name}"] option`)]
    .map((o) => o.textContent.trim())
    .slice(1);
}

async function setField(element, name, value) {
  const field = q(element, `[name="${name}"]`);
  field.value = value;
  field.dispatchEvent(
    new CustomEvent(field.tagName === "SELECT" ? "change" : "input")
  );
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
  await setField(element, "relationship", "Peer");
  await setField(element, "strength", "Professional_Strength_01");
  await setField(element, "outcome", "Professional_Outcome_01");
}

async function submit(element) {
  q(element, "form").dispatchEvent(
    new CustomEvent("submit", { cancelable: true })
  );
  await flushPromises();
}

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
    expect(submitTestimonial).not.toHaveBeenCalled();
  });

  it("draws its box, heading, fields and mode buttons from the shared styles", async () => {
    const element = await ready();
    expect(q(element, "section").classList.contains("pf-panel")).toBe(true);
    expect(q(element, "h2").classList.contains("section-heading-panel")).toBe(
      true
    );
    const fields = element.shadowRoot.querySelectorAll(
      "form input:not([tabindex='-1']), form select, form textarea"
    );
    expect(fields.length).toBeGreaterThan(0);
    fields.forEach((field) => {
      expect(field.classList.contains("nc-control")).toBe(true);
    });
    ["mode-builder", "mode-own"].forEach((id) => {
      expect(
        q(element, `[data-id="${id}"]`).classList.contains("nc-toggle")
      ).toBe(true);
    });
    expect(q(element, '[data-id="vibe-toggle"]').getAttribute("role")).toBe(
      "switch"
    );
  });

  it("holds the sentence in one fieldset whose legend reads it, each blank labelled", async () => {
    const element = await ready();
    const fieldset = q(element, "fieldset");
    expect(
      fieldset.querySelector("legend").textContent.replace(/\s+/g, " ").trim()
    ).toBe(
      "Your sentence: I'm a [relationship], and Ryan [strength]. The result? [outcome]"
    );
    // The test renderer suffixes template ids, so the for values are matched by prefix.
    const labels = [...fieldset.querySelectorAll("label")].map((l) => [
      l.getAttribute("for").replace(/-\d+$/, ""),
      l.textContent.trim()
    ]);
    expect(labels).toEqual([
      ["relationship", "I'm a"],
      ["strength", "and Ryan"],
      ["outcome", "The result?"]
    ]);
    for (const [id] of labels) {
      expect(fieldset.querySelector(`select[name="${id}"]`)).not.toBeNull();
    }
  });

  it("previews the finished sentence in a polite live region", async () => {
    const element = await ready();
    const preview = q(element, '[data-id="preview"]');
    expect(preview.getAttribute("aria-live")).toBe("polite");
    expect(preview.textContent.trim()).toBe(
      "Pick all three blanks to see your sentence."
    );
    await fillValid(element);
    expect(preview.textContent.trim()).toBe(
      "Your sentence: I'm a peer, and Ryan explains the complex simply. The result? We launched on time."
    );
  });

  it("Professional shows only Professional fragments and Casual only Casual", async () => {
    const element = await ready();
    const professional = FRAGMENTS.filter(
      (f) => f.vibe === "Professional" && f.slot === "Strength"
    ).map((f) => f.text);
    expect(optionTexts(element, "strength")).toEqual(professional);

    q(element, '[data-id="vibe-toggle"]').click();
    await flushPromises();
    const casual = FRAGMENTS.filter(
      (f) => f.vibe === "Casual" && f.slot === "Strength"
    ).map((f) => f.text);
    expect(optionTexts(element, "strength")).toEqual(casual);
    expect(optionTexts(element, "strength")).toContain("is the GOAT");
  });

  it("switching the vibe clears the two phrase blanks", async () => {
    const element = await ready();
    await fillValid(element);
    q(element, '[data-id="vibe-toggle"]').click();
    await flushPromises();
    expect(q(element, '[name="strength"]').value).toBe("");
    expect(q(element, '[name="outcome"]').value).toBe("");
    expect(q(element, '[name="relationship"]').value).toBe("Peer");
    expect(q(element, '[data-id="vibe-status"]').textContent.trim()).toBe(
      "Casual phrases are showing."
    );
  });

  it("a Recruiter or a Fan sees only Anyone outcomes", async () => {
    const element = await ready();
    const anyone = FRAGMENTS.filter(
      (f) =>
        f.vibe === "Professional" &&
        f.slot === "Outcome" &&
        f.audience === "Anyone"
    ).map((f) => f.text);
    await setField(element, "relationship", "Peer");
    expect(optionTexts(element, "outcome")).toHaveLength(8);
    await setField(element, "relationship", "Recruiter");
    expect(optionTexts(element, "outcome")).toEqual(anyone);
    await setField(element, "relationship", "Fan");
    expect(optionTexts(element, "outcome")).toEqual(anyone);
  });

  it("drops a worked together outcome when the relationship changes to Recruiter", async () => {
    const element = await ready();
    await fillValid(element);
    await setField(element, "relationship", "Recruiter");
    expect(q(element, '[name="outcome"]').value).toBe("");
    await setField(element, "outcome", "Professional_Outcome_07");
    await setField(element, "relationship", "Fan");
    expect(q(element, '[name="outcome"]').value).toBe(
      "Professional_Outcome_07"
    );
  });

  it("keeps submit enabled and answers an invalid send with a message and focus", async () => {
    const element = await ready();
    const button = q(element, '[data-id="submit"]');
    expect(button.disabled).toBe(false);

    await submit(element);
    expect(submitTestimonial).not.toHaveBeenCalled();
    const text = (name) =>
      q(element, `[data-id="${name}-error"]`).textContent.trim();
    expect(text("authorName")).toBe("Enter your name.");
    expect(text("relationship")).toBe("Choose how you know me.");
    expect(text("strength")).toBe("Choose a strength.");
    expect(text("outcome")).toBe("Choose a result.");
    expect(q(element, '[name="authorName"]').getAttribute("aria-invalid")).toBe(
      "true"
    );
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
      q(element, '[name="relationship"]')
    );

    await setField(element, "relationship", "Peer");
    await setField(element, "strength", "Professional_Strength_01");
    await setField(element, "outcome", "Professional_Outcome_01");
    await setField(element, "authorName", "x".repeat(MAX_NAME_LENGTH + 1));
    await submit(element);
    expect(text("authorName")).toBe("Use 80 characters or fewer.");
    await setField(element, "authorName", "Ada");
    await setField(element, "authorTitle", "t".repeat(101));
    await submit(element);
    expect(text("authorTitle")).toBe("Use 100 characters or fewer.");
    await setField(element, "authorTitle", "");
    await setField(element, "note", "n".repeat(MAX_NOTE_LENGTH + 1));
    await submit(element);
    expect(text("note")).toBe("Use 255 characters or fewer.");
    expect(submitTestimonial).not.toHaveBeenCalled();
  });

  it("sets the native length limits and the relationship values", async () => {
    const element = await ready();
    expect(q(element, '[name="authorName"]').maxLength).toBe(80);
    expect(q(element, '[name="authorTitle"]').maxLength).toBe(100);
    expect(q(element, '[name="note"]').maxLength).toBe(255);
    expect(optionValues(element, "relationship")).toEqual([
      "",
      "Manager",
      "Peer",
      "Client",
      "Recruiter",
      "Fan"
    ]);
  });

  it("sends the exact trimmed arguments, then shows success and resets", async () => {
    submitTestimonial.mockResolvedValue("a0B000000000001AAA");
    const element = await ready();
    await fillValid(element);
    await setField(element, "note", "  Calm and clear.  ");

    await submit(element);
    await flushPromises();

    expect(submitTestimonial).toHaveBeenCalledTimes(1);
    const args = submitTestimonial.mock.calls[0][0];
    expect(args).toEqual({
      authorName: "Ada Lovelace",
      authorTitle: "CTO",
      relationship: "Peer",
      vibeMode: "Professional",
      strengthId: "Professional_Strength_01",
      outcomeId: "Professional_Outcome_01",
      note: "Calm and clear.",
      website: null,
      elapsedMs: expect.any(Number)
    });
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

  it("sends a blank title and note as null, and a Casual vibe when switched", async () => {
    submitTestimonial.mockResolvedValue("a0B000000000002AAA");
    const element = await ready();
    q(element, '[data-id="vibe-toggle"]').click();
    await flushPromises();
    await setField(element, "authorName", "Grace");
    await setField(element, "authorTitle", "   ");
    await setField(element, "relationship", "Fan");
    await setField(element, "strength", "Casual_Strength_09");
    await setField(element, "outcome", "Casual_Outcome_05");

    await submit(element);
    await flushPromises();

    const args = submitTestimonial.mock.calls[0][0];
    expect(args.authorTitle).toBeNull();
    expect(args.note).toBeNull();
    expect(args.vibeMode).toBe("Casual");
  });

  it("sends the honeypot when something filled it", async () => {
    submitTestimonial.mockResolvedValue(null);
    const element = await ready();
    await fillValid(element);
    await setField(element, "website", "https://spam.example");
    await submit(element);
    expect(submitTestimonial.mock.calls[0][0].website).toBe(
      "https://spam.example"
    );
  });

  it("hides the honeypot from people and assistive technology", async () => {
    const element = await ready();
    const trap = q(element, ".trap");
    expect(trap.getAttribute("aria-hidden")).toBe("true");
    expect(trap.querySelector("input").getAttribute("tabindex")).toBe("-1");
  });

  it("shows the server's rate-limit message and keeps the input", async () => {
    submitTestimonial.mockRejectedValue({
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
    expect(q(element, '[data-id="submit"]').disabled).toBe(false);
  });

  it("says so and sends nothing when the fragments cannot load", async () => {
    const element = createComponent();
    getFragments.error();
    await flushPromises();
    expect(q(element, '[data-id="load-error"]').textContent.trim()).toBe(
      "The sentence builder could not load. Try again later, or reach me on LinkedIn."
    );
    // Submit stays on, and a send says nothing more and calls nothing.
    expect(q(element, '[data-id="submit"]').disabled).toBe(false);
    await submit(element);
    expect(submitTestimonial).not.toHaveBeenCalled();
  });

  it("falls back to a readable message when the error has no body", () => {
    expect(errorMessage(new Error("network"))).toBe(
      "Your testimonial could not be saved. Try again later."
    );
    expect(errorMessage({ body: [{ message: "a" }, { message: "b" }] })).toBe(
      "a, b"
    );
  });

  it("the vibe switch keeps one label and announces its state separately", async () => {
    const element = await ready();
    const toggle = q(element, '[data-id="vibe-toggle"]');
    expect(toggle.getAttribute("role")).toBe("switch");
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    const label = q(element, ".vibe-field .nc-label");
    expect(label.textContent.trim()).toBe("Casual vibe");
    // The switch is named by that label alone, and the visible state is hidden from the name.
    expect(toggle.getAttribute("aria-labelledby").replace(/-\d+$/, "")).toBe(
      "vibe-label"
    );
    expect(
      toggle.querySelector(".vibe-value").getAttribute("aria-hidden")
    ).toBe("true");
    expect(
      q(element, '[data-id="vibe-status"]').getAttribute("aria-live")
    ).toBe("polite");
    toggle.click();
    await flushPromises();
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    expect(label.textContent.trim()).toBe("Casual vibe");
    expect(q(element, ".vibe-value").textContent).toBe("On");
    expect(q(element, ".vibe-field .nc-hint").textContent).toBe(
      "Casual shows the fun phrases."
    );
    expect(q(element, '[data-id="vibe-status"]').textContent.trim()).toBe(
      "Casual phrases are showing."
    );
    toggle.click();
    await flushPromises();
    expect(q(element, ".vibe-value").textContent).toBe("Off");
    expect(q(element, '[data-id="vibe-status"]').textContent.trim()).toBe(
      "Professional phrases are showing."
    );
  });

  it("moves the switch with a transform and stops the motion under reduce motion", () => {
    const css = readFileSync(
      join(__dirname, "..", "testimonialSubmit.css"),
      "utf8"
    );
    expect(css).toMatch(/transition: transform/);
    expect(css).not.toMatch(/transition: left/);
    expect(css).toMatch(
      /@media \(prefers-reduced-motion: reduce\)\s*\{\s*\.vibe-thumb\s*\{\s*transition: none/
    );
    expect(css).toMatch(
      /@media \(prefers-reduced-motion: reduce\)\s*\{\s*\.thanks\s*\{\s*animation: none/
    );
  });

  it("composes the sentence the server stores", () => {
    expect(composeSentence("Fan", "is the GOAT", "Instant fan.")).toBe(
      "I'm a fan or visitor, and Ryan is the GOAT. The result? Instant fan."
    );
  });

  it("mirrors the limits and relationships in TestimonialController", () => {
    const source = readFileSync(
      join(DEFAULT_DIR, "classes", "TestimonialController.cls"),
      "utf8"
    );
    expect(source).toMatch(
      new RegExp(`MAX_AUTHOR_NAME_LENGTH = ${MAX_NAME_LENGTH};`)
    );
    expect(source).toMatch(new RegExp(`MAX_NOTE_LENGTH = ${MAX_NOTE_LENGTH};`));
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
      submitTestimonial.mockReturnValue(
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
      expect(submitTestimonial).toHaveBeenCalledTimes(1);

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

    it("sends the vibe and accepted, and nothing the visitor typed or chose", async () => {
      submitTestimonial.mockResolvedValue(undefined);
      const element = await ready();
      await fillValid(element);
      await setField(element, "note", "A private note");
      await submit(element);
      await flushPromises();

      expect(sentParams()).toEqual([
        { vibe: "Professional", outcome: "accepted" }
      ]);
      const everything = JSON.stringify(window.gtag.mock.calls);
      for (const typed of [
        "Ada",
        "CTO",
        "Peer",
        "Professional_Strength_01",
        "Professional_Outcome_01",
        "private note"
      ]) {
        expect(everything).not.toContain(typed);
      }
    });

    it("sends the Casual vibe when the switch is on", async () => {
      submitTestimonial.mockResolvedValue(undefined);
      const element = await ready();
      q(element, '[data-id="vibe-toggle"]').click();
      await flushPromises();
      await setField(element, "authorName", "Ada");
      await setField(element, "relationship", "Peer");
      const strength = FRAGMENTS.find(
        (f) => f.vibe === "Casual" && f.slot === "Strength"
      );
      const outcome = FRAGMENTS.find(
        (f) => f.vibe === "Casual" && f.slot === "Outcome"
      );
      await setField(element, "strength", strength.id);
      await setField(element, "outcome", outcome.id);
      await submit(element);
      await flushPromises();
      expect(sentParams()).toEqual([{ vibe: "Casual", outcome: "accepted" }]);
    });

    it("sends rate_limited for the rate limit and invalid for other refusals", async () => {
      submitTestimonial.mockRejectedValueOnce({
        body: { message: RATE_LIMITED_TEXT }
      });
      const element = await ready();
      await fillValid(element);
      await submit(element);
      await flushPromises();

      submitTestimonial.mockRejectedValueOnce({
        body: { message: "Choose a strength from the list." }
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
      expect(submitTestimonial).not.toHaveBeenCalled();
      expect(sentParams()).toEqual([]);
    });
  });
});

describe("c-testimonial-submit, written in the reviewer's own words", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    jest.clearAllMocks();
  });

  async function ownWordsForm() {
    const element = await ready();
    q(element, '[data-id="mode-own"]').click();
    await flushPromises();
    return element;
  }

  it("starts on the sentence builder and switches to one review box", async () => {
    const element = await ready();
    expect(
      q(element, '[data-id="mode-builder"]').getAttribute("aria-pressed")
    ).toBe("true");
    expect(q(element, '[data-id="sentence"]')).not.toBeNull();
    expect(q(element, '[name="ownWords"]')).toBeNull();

    q(element, '[data-id="mode-own"]').click();
    await flushPromises();
    expect(
      q(element, '[data-id="mode-own"]').getAttribute("aria-pressed")
    ).toBe("true");
    expect(
      q(element, '[data-id="mode-builder"]').getAttribute("aria-pressed")
    ).toBe("false");
    expect(q(element, '[data-id="sentence"]')).toBeNull();
    expect(q(element, '[name="note"]')).toBeNull();
    expect(q(element, '[name="relationship"]')).not.toBeNull();
    expect(q(element, '[name="ownWords"]').getAttribute("maxlength")).toBe(
      String(MAX_OWN_WORDS_LENGTH)
    );
  });

  it("asks how the visitor knows me in my own words", async () => {
    const element = await ownWordsForm();
    expect(q(element, '[data-id="own-words"] label').textContent.trim()).toBe(
      "How do you know me?"
    );
  });

  it("asks for the review and focuses it when it is blank", async () => {
    const element = await ownWordsForm();
    await setField(element, "authorName", "Ada Lovelace");
    await setField(element, "relationship", "Client");
    await submit(element);

    expect(q(element, '[data-id="ownWords-error"]').textContent.trim()).toBe(
      "Write your review."
    );
    expect(element.shadowRoot.activeElement).toBe(
      q(element, '[name="ownWords"]')
    );
    expect(submitOwnTestimonial).not.toHaveBeenCalled();
  });

  it("refuses a review over the limit", async () => {
    const element = await ownWordsForm();
    await setField(element, "authorName", "Ada Lovelace");
    await setField(element, "relationship", "Client");
    await setField(element, "ownWords", "x".repeat(MAX_OWN_WORDS_LENGTH + 1));
    await submit(element);
    expect(q(element, '[data-id="ownWords-error"]').textContent.trim()).toBe(
      `Use ${MAX_OWN_WORDS_LENGTH} characters or fewer.`
    );
  });

  it("sends the review to submitOwnTestimonial with no phrases and no note", async () => {
    submitOwnTestimonial.mockResolvedValue("a0B000000000009AAA");
    const element = await ownWordsForm();
    await setField(element, "authorName", "  Ada Lovelace  ");
    await setField(element, "relationship", "Client");
    await setField(
      element,
      "ownWords",
      "  Ryan rebuilt our release process.  "
    );
    await submit(element);
    await flushPromises();

    expect(submitTestimonial).not.toHaveBeenCalled();
    expect(submitOwnTestimonial.mock.calls[0][0]).toEqual({
      authorName: "Ada Lovelace",
      authorTitle: null,
      relationship: "Client",
      vibeMode: "Professional",
      ownWords: "Ryan rebuilt our release process.",
      website: null,
      elapsedMs: expect.any(Number)
    });
    expect(q(element, '[data-id="success"]')).not.toBeNull();
  });

  it("counts the review against its limit and warns near it", async () => {
    const element = await ownWordsForm();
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

  it("holds the same review limit as the controller", () => {
    const source = readFileSync(
      join(DEFAULT_DIR, "classes", "TestimonialController.cls"),
      "utf8"
    );
    expect(source).toMatch(/MAX_OWN_WORDS_LENGTH = MAX_CONTEXT_LENGTH;/);
    expect(source).toMatch(
      new RegExp(`MAX_CONTEXT_LENGTH = ${MAX_OWN_WORDS_LENGTH};`)
    );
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
      expect(submitTestimonial).not.toHaveBeenCalled();
      expect(q(element, '[data-id="success"]')).toBeNull();
    });

    it("shows no note and leaves controls on when live", async () => {
      const element = createComponent();
      getFragments.emit(FRAGMENTS);
      await flushPromises();
      expect(q(element, '[data-id="paused-note"]')).toBeNull();
      const submitButton = q(element, '[data-id="submit"]');
      expect(submitButton.disabled).toBe(false);
      expect(q(element, '[name="authorName"]').disabled).toBe(false);
    });
  });
});
