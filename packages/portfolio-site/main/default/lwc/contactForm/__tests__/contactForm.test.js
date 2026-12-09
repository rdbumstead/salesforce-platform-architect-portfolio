/**
 * @description       : Unit tests for the contactForm LWC.
 *                      ContactFormController.submitContact is a mocked imperative call. The drift
 *                      test reads the controller source so the form limits stay in step.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @Created           : 10/23/2026
 **/
import { readFileSync } from "fs";
import { join } from "path";
import { createElement } from "@lwc/engine-dom";
import ContactForm, {
  MAX_FIRST_NAME,
  MAX_LAST_NAME,
  MAX_EMAIL,
  MAX_COMPANY,
  MAX_MESSAGE,
  FIELD_ERRORS,
  errorMessage,
  refusedOutcome
} from "c/contactForm";
import submitContact from "@salesforce/apex/ContactFormController.submitContact";
import DAILY_CAP_LABEL from "@salesforce/label/c.Contact_Form_Daily_Cap";

jest.mock(
  "@salesforce/apex/ContactFormController.submitContact",
  () => ({ default: jest.fn() }),
  { virtual: true }
);

// Left alone, Jest hands a label import its own name, c.Contact_Form_Daily_Cap. The mock
// gives it the value from the package's labels file instead, read by the same reader the
// static build uses, so these tests read the text Salesforce and the static build serve.
jest.mock(
  "@salesforce/label/c.Contact_Form_Daily_Cap",
  () => {
    const { join: joinPath } = require("path");
    const root = joinPath(__dirname, "..", "..", "..", "..", "..", "..", "..");
    const { readCustomLabels } = require(
      joinPath(root, "scripts", "custom-labels.js")
    );
    const labels = readCustomLabels(
      joinPath(
        root,
        "packages/portfolio-site/main/default/labels/CustomLabels.labels-meta.xml"
      )
    );
    if (!labels.has("Contact_Form_Daily_Cap")) {
      throw new Error("The labels file has no Contact_Form_Daily_Cap label.");
    }
    return { default: labels.get("Contact_Form_Daily_Cap") };
  },
  { virtual: true }
);

const flushPromises = () => new Promise((resolve) => process.nextTick(resolve));

function createComponent(props = {}) {
  const element = createElement("c-contact-form", { is: ContactForm });
  Object.assign(element, props);
  document.body.appendChild(element);
  return element;
}

function q(element, selector) {
  return element.shadowRoot.querySelector(selector);
}

async function setField(element, name, value) {
  const field = q(element, `[name="${name}"]`);
  field.value = value;
  field.dispatchEvent(new CustomEvent("input"));
  await flushPromises();
}

async function fillValid(element) {
  await setField(element, "firstName", "  Ada ");
  await setField(element, "lastName", " Lovelace ");
  await setField(element, "email", " ada@example.com ");
  await setField(element, "message", "  Hello Ryan  ");
}

async function submit(element) {
  q(element, "form").dispatchEvent(
    new CustomEvent("submit", { cancelable: true })
  );
  await flushPromises();
}

describe("c-contact-form", () => {
  const originalHash = window.location.hash;

  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    jest.clearAllMocks();
    window.location.hash = originalHash;
  });

  it("shows the default heading inside a wrapper with id contact", async () => {
    const element = createComponent();
    await flushPromises();
    const wrapper = q(element, ".contact-heading-wrap");
    // The template id is "contact". The test renderer suffixes template ids.
    expect(wrapper.id).toMatch(/^contact/);
    expect(wrapper.querySelector("h2").textContent.trim()).toBe("Get in touch");
  });

  it("takes a heading and an intro", async () => {
    const element = createComponent({
      heading: "Write to Ryan",
      intro: "Questions welcome."
    });
    await flushPromises();
    expect(q(element, "h2").textContent.trim()).toBe("Write to Ryan");
    expect(q(element, ".contact-intro").textContent).toBe("Questions welcome.");
  });

  it("labels every field and shows the privacy note", async () => {
    const element = createComponent();
    await flushPromises();
    for (const id of ["firstName", "lastName", "email", "company", "message"]) {
      const label = element.shadowRoot.querySelector(`label[for^="${id}"]`);
      expect(label).not.toBeNull();
    }
    expect(q(element, '[data-id="privacy"]').textContent).toBe(
      "Your details go only to me, are used only to reply, and are never shared."
    );
  });

  it("draws its box, heading and fields from the shared styles", async () => {
    const element = createComponent();
    await flushPromises();
    expect(q(element, "section").classList.contains("pf-panel")).toBe(true);
    const heading = q(element, '[data-id="heading"]');
    expect(heading.classList.contains("section-heading")).toBe(true);
    expect(heading.classList.contains("section-heading-panel")).toBe(true);
    for (const id of ["firstName", "lastName", "email", "company", "message"]) {
      expect(
        q(element, `[name="${id}"]`).classList.contains("nc-control")
      ).toBe(true);
    }
    expect(element.shadowRoot.querySelector(".field-input")).toBeNull();
  });

  it("sets the native limits to the server limits", async () => {
    const element = createComponent();
    await flushPromises();
    expect(q(element, '[name="firstName"]').maxLength).toBe(MAX_FIRST_NAME);
    expect(q(element, '[name="lastName"]').maxLength).toBe(MAX_LAST_NAME);
    expect(q(element, '[name="email"]').maxLength).toBe(MAX_EMAIL);
    expect(q(element, '[name="company"]').maxLength).toBe(MAX_COMPANY);
    expect(q(element, '[name="message"]').maxLength).toBe(MAX_MESSAGE);
  });

  it("keeps send enabled and answers an invalid send with a message and focus", async () => {
    const element = createComponent();
    await flushPromises();
    const button = q(element, '[data-id="submit"]');
    expect(button.disabled).toBe(false);

    await submit(element);
    expect(submitContact).not.toHaveBeenCalled();
    const text = (name) =>
      q(element, `[data-id="${name}-error"]`).textContent.trim();
    expect(text("firstName")).toBe("Enter your first name.");
    expect(text("lastName")).toBe("Enter your last name.");
    expect(text("email")).toBe("Enter your email address.");
    expect(text("message")).toBe("Write a message.");
    expect(q(element, '[data-id="company-error"]')).toBeNull();
    expect(q(element, '[name="firstName"]').getAttribute("aria-invalid")).toBe(
      "true"
    );
    expect(element.shadowRoot.activeElement).toBe(
      q(element, '[name="firstName"]')
    );

    // A message goes as soon as its field is touched, and focus goes to the next one.
    await setField(element, "firstName", "Ada");
    expect(q(element, '[data-id="firstName-error"]')).toBeNull();
    await submit(element);
    expect(element.shadowRoot.activeElement).toBe(
      q(element, '[name="lastName"]')
    );

    await fillValid(element);
    await setField(element, "email", "not-an-email");
    await submit(element);
    expect(text("email")).toBe(
      "Enter a valid email address, like name@example.com."
    );
    expect(element.shadowRoot.activeElement).toBe(q(element, '[name="email"]'));
    await setField(element, "email", "ada@example.com");
    await setField(element, "message", "x".repeat(MAX_MESSAGE + 1));
    await submit(element);
    expect(text("message")).toBe("Use 2000 characters or fewer.");
    await setField(element, "message", "Hello");
    await setField(element, "company", "c".repeat(MAX_COMPANY + 1));
    await submit(element);
    expect(text("company")).toBe("Use 255 characters or fewer.");
    expect(submitContact).not.toHaveBeenCalled();
  });

  it("names a bad email and an empty required field when each is left", async () => {
    const element = createComponent();
    await flushPromises();
    const blur = async (name) => {
      q(element, `[name="${name}"]`).dispatchEvent(new CustomEvent("blur"));
      await flushPromises();
    };
    await setField(element, "email", "not-an-email");
    await blur("email");
    const email = q(element, '[name="email"]');
    expect(email.getAttribute("aria-invalid")).toBe("true");
    expect(q(element, '[data-id="email-error"]').textContent).toBe(
      FIELD_ERRORS.email
    );
    expect(email.getAttribute("aria-describedby")).toContain("email-error");
    await blur("firstName");
    expect(q(element, '[name="firstName"]').getAttribute("aria-invalid")).toBe(
      "true"
    );
    expect(q(element, '[data-id="firstName-error"]').textContent).toBe(
      FIELD_ERRORS.firstName
    );
    // A field not yet visited stays quiet, and the optional company stays quiet empty.
    expect(q(element, '[data-id="lastName-error"]')).toBeNull();
    await blur("company");
    expect(q(element, '[data-id="company-error"]')).toBeNull();
    expect(submitContact).not.toHaveBeenCalled();
  });

  it("clears the message once the value is valid, on typing and on the next blur", async () => {
    const element = createComponent();
    await flushPromises();
    const email = q(element, '[name="email"]');
    await setField(element, "email", "bad");
    email.dispatchEvent(new CustomEvent("blur"));
    await flushPromises();
    expect(q(element, '[data-id="email-error"]')).not.toBeNull();
    await setField(element, "email", "ada@example.com");
    expect(q(element, '[data-id="email-error"]')).toBeNull();
    expect(email.getAttribute("aria-invalid")).toBeNull();
    await setField(element, "email", "bad");
    email.dispatchEvent(new CustomEvent("blur"));
    await flushPromises();
    await setField(element, "email", "ada@example.com");
    email.dispatchEvent(new CustomEvent("blur"));
    await flushPromises();
    expect(q(element, '[data-id="email-error"]')).toBeNull();
  });

  it("skips the blur caused by a press on Send, which reports every field itself", async () => {
    const element = createComponent();
    await flushPromises();
    q(element, '[name="firstName"]').dispatchEvent(
      new FocusEvent("blur", {
        relatedTarget: q(element, '[data-id="submit"]')
      })
    );
    await flushPromises();
    expect(q(element, '[data-id="firstName-error"]')).toBeNull();
    await submit(element);
    expect(q(element, '[data-id="firstName-error"]')).not.toBeNull();
  });

  it("fades the thank you panel in and stops that under reduce motion", () => {
    const css = readFileSync(join(__dirname, "..", "contactForm.css"), "utf8");
    expect(css).toMatch(/animation: thanks-in/);
    expect(css).toMatch(
      /@media \(prefers-reduced-motion: reduce\)\s*\{\s*\.message-success\s*\{\s*animation: none/
    );
  });

  it("sends trimmed values with the time and the honeypot, then thanks inline", async () => {
    submitContact.mockResolvedValue({ received: true });
    const element = createComponent();
    await flushPromises();
    await fillValid(element);

    await submit(element);
    await flushPromises();

    expect(submitContact).toHaveBeenCalledWith({
      firstName: "Ada",
      lastName: "Lovelace",
      email: "ada@example.com",
      company: null,
      message: "Hello Ryan",
      website: null,
      elapsedMs: expect.any(Number)
    });
    const success = q(element, '[data-id="success"]');
    expect(success.textContent).toContain("Thanks, check your inbox.");
    expect(q(element, '[data-id="status"]').getAttribute("aria-live")).toBe(
      "polite"
    );
    expect(q(element, "form")).toBeNull();
    expect(element.shadowRoot.activeElement).toBe(success);
  });

  it("sends a company and a filled honeypot as typed", async () => {
    submitContact.mockResolvedValue({ received: true });
    const element = createComponent();
    await flushPromises();
    await fillValid(element);
    await setField(element, "company", " Acme ");
    await setField(element, "website", "https://spam.example");
    await submit(element);
    const args = submitContact.mock.calls[0][0];
    expect(args.company).toBe("Acme");
    expect(args.website).toBe("https://spam.example");
  });

  it("hides the honeypot from people and assistive technology", async () => {
    const element = createComponent();
    await flushPromises();
    const trap = q(element, ".trap");
    expect(trap.getAttribute("aria-hidden")).toBe("true");
    expect(trap.querySelector("input").getAttribute("tabindex")).toBe("-1");
  });

  it("shows the server's message and keeps the input", async () => {
    submitContact.mockRejectedValue({
      body: { message: "Enter a valid email address, like name@example.com." }
    });
    const element = createComponent();
    await flushPromises();
    await fillValid(element);
    await submit(element);
    await flushPromises();
    const error = q(element, '[data-id="error"]');
    expect(error.textContent.trim()).toBe(
      "Enter a valid email address, like name@example.com."
    );
    expect(error.getAttribute("role")).toBe("alert");
    expect(q(element, '[name="lastName"]').value).toBe(" Lovelace ");
    expect(errorMessage(new Error("x"))).toBe(
      "Your message could not be sent. Try again later."
    );
  });

  it("focuses its heading when the address ends in #contact on load", async () => {
    window.location.hash = "#contact";
    const scroll = jest.fn();
    Element.prototype.scrollIntoView = scroll;
    const element = createComponent();
    await flushPromises();
    const heading = q(element, '[data-id="heading"]');
    expect(element.shadowRoot.activeElement).toBe(heading);
    expect(heading.getAttribute("tabindex")).toBe("-1");
    expect(scroll).toHaveBeenCalled();
  });

  it("focuses its heading on a later hashchange to #contact", async () => {
    window.location.hash = "";
    const element = createComponent();
    await flushPromises();
    expect(element.shadowRoot.activeElement).toBeNull();
    window.location.hash = "#contact";
    window.dispatchEvent(new CustomEvent("hashchange"));
    await flushPromises();
    expect(element.shadowRoot.activeElement).toBe(
      q(element, '[data-id="heading"]')
    );
  });

  it("stops listening for hashchange when removed", async () => {
    const remove = jest.spyOn(window, "removeEventListener");
    const element = createComponent();
    await flushPromises();
    document.body.removeChild(element);
    expect(remove).toHaveBeenCalledWith("hashchange", expect.any(Function));
    remove.mockRestore();
  });

  it("mirrors the limits in ContactFormController", () => {
    const source = readFileSync(
      join(__dirname, "..", "..", "..", "classes", "ContactFormController.cls"),
      "utf8"
    );
    expect(source).toMatch(new RegExp(`MAX_FIRST_NAME = ${MAX_FIRST_NAME};`));
    expect(source).toMatch(new RegExp(`MAX_LAST_NAME = ${MAX_LAST_NAME};`));
    expect(source).toMatch(new RegExp(`MAX_EMAIL = ${MAX_EMAIL};`));
    expect(source).toMatch(new RegExp(`MAX_COMPANY = ${MAX_COMPANY};`));
    expect(source).toMatch(new RegExp(`MAX_MESSAGE = ${MAX_MESSAGE};`));
  });

  it("reads the daily cap message from its custom label, as the controller does", () => {
    expect(DAILY_CAP_LABEL).toBe(
      "The form has had a lot of messages today. Try again tomorrow, or reach me on LinkedIn."
    );
    const source = readFileSync(
      join(__dirname, "..", "..", "..", "classes", "ContactFormController.cls"),
      "utf8"
    );
    expect(source).toContain(
      "RATE_LIMITED_MESSAGE = System.Label.Contact_Form_Daily_Cap;"
    );
  });

  it("tells rate_limited from invalid by the label text alone", () => {
    expect(refusedOutcome(DAILY_CAP_LABEL)).toBe("rate_limited");
    expect(refusedOutcome(`${DAILY_CAP_LABEL} `)).toBe("invalid");
    expect(
      refusedOutcome("Too many tries. Wait a minute and send again.")
    ).toBe("invalid");
    expect(refusedOutcome("c.Contact_Form_Daily_Cap")).toBe("invalid");
  });

  describe("for a screen reader", () => {
    it("moves focus only once the first invalid field shows its error", async () => {
      const element = createComponent();
      await flushPromises();
      const field = q(element, '[name="firstName"]');
      const seen = [];
      const focus = field.focus.bind(field);
      field.focus = () => {
        seen.push({
          invalid: field.getAttribute("aria-invalid"),
          error: q(element, '[data-id="firstName-error"]')
        });
        focus();
      };
      await submit(element);
      expect(seen).toHaveLength(1);
      expect(seen[0].invalid).toBe("true");
      expect(seen[0].error.textContent.trim()).toBe("Enter your first name.");
      expect(element.shadowRoot.activeElement).toBe(field);

      // A second send with the same message renders nothing new and still moves focus.
      q(element, '[data-id="submit"]').focus();
      await submit(element);
      expect(seen).toHaveLength(2);
      expect(element.shadowRoot.activeElement).toBe(field);
    });

    it("keeps the send button focusable while sending and after a refusal", async () => {
      let refuse;
      submitContact.mockReturnValue(
        new Promise((resolve, reject) => {
          refuse = reject;
        })
      );
      const element = createComponent();
      await flushPromises();
      await fillValid(element);
      const button = q(element, '[data-id="submit"]');
      button.focus();
      await submit(element);

      expect(button.textContent.trim()).toBe("Sending");
      expect(button.disabled).toBe(false);
      expect(button.getAttribute("aria-disabled")).toBe("true");
      expect(element.shadowRoot.activeElement).toBe(button);
      await submit(element);
      expect(submitContact).toHaveBeenCalledTimes(1);

      refuse({ body: { message: DAILY_CAP_LABEL } });
      await flushPromises();
      expect(q(element, '[data-id="error"]').textContent.trim()).toBe(
        DAILY_CAP_LABEL
      );
      expect(button.getAttribute("aria-disabled")).toBeNull();
      expect(element.shadowRoot.activeElement).toBe(button);
    });

    it("puts the paused note before the first field and describes the form with it", async () => {
      const element = createComponent({ paused: true });
      await flushPromises();
      const note = q(element, '[data-id="paused-note"]');
      const form = q(element, "form");
      expect(form.firstElementChild).toBe(note);
      expect(
        note.compareDocumentPosition(q(element, '[name="firstName"]')) &
          Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy();
      expect(form.getAttribute("aria-describedby")).toBe(note.id);
      expect(note.id).toMatch(/^paused-note/);
    });

    it("gives a live form no description", async () => {
      const element = createComponent();
      await flushPromises();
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
        .filter((call) => call[1] === "contact_form_submitted")
        .map((call) => call[2]);
    }

    it("sends accepted, and nothing the visitor typed, on a saved message", async () => {
      submitContact.mockResolvedValue({ received: true });
      const element = createComponent();
      await flushPromises();
      await fillValid(element);
      await setField(element, "company", "Analytical Engines");
      await submit(element);
      await flushPromises();

      expect(sentParams()).toEqual([{ outcome: "accepted" }]);
      const everything = JSON.stringify(window.gtag.mock.calls);
      for (const typed of [
        "Ada",
        "Lovelace",
        "ada@example.com",
        "Hello",
        "Analytical"
      ]) {
        expect(everything).not.toContain(typed);
      }
    });

    it("sends rate_limited when the daily cap is reached", async () => {
      submitContact.mockRejectedValue({ body: { message: DAILY_CAP_LABEL } });
      const element = createComponent();
      await flushPromises();
      await fillValid(element);
      await submit(element);
      await flushPromises();
      expect(sentParams()).toEqual([{ outcome: "rate_limited" }]);
      expect(element.shadowRoot.textContent).toContain(DAILY_CAP_LABEL);
    });

    it("sends invalid for any other refusal, without the message", async () => {
      submitContact.mockRejectedValue({
        body: { message: "Enter a valid email address, like name@example.com." }
      });
      const element = createComponent();
      await flushPromises();
      await fillValid(element);
      await submit(element);
      await flushPromises();
      expect(sentParams()).toEqual([{ outcome: "invalid" }]);
      expect(refusedOutcome("anything else")).toBe("invalid");
    });

    it("sends nothing while the form is not valid", async () => {
      const element = createComponent();
      await flushPromises();
      await submit(element);
      await flushPromises();
      expect(submitContact).not.toHaveBeenCalled();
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
      expect(submitContact).not.toHaveBeenCalled();
      expect(q(element, '[data-id="success"]')).toBeNull();
    });

    it("shows no note and leaves controls on when live", async () => {
      const element = createComponent();

      await flushPromises();
      expect(q(element, '[data-id="paused-note"]')).toBeNull();
      const submitButton = q(element, '[data-id="submit"]');
      expect(submitButton.disabled).toBe(false);
      expect(q(element, '[name="firstName"]').disabled).toBe(false);
    });
  });
});
