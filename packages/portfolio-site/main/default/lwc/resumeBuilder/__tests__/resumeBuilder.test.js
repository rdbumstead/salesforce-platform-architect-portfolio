/**
 * @description       : Unit tests for resumeBuilder LWC. The getResume wire adapter, the
 *                      resource loader and the font fetch are mocked, so no mock data lives in
 *                      the component. The PDF tests run the real writer against a stand in for
 *                      jsPDF that measures text and records every piece drawn.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @Created           : 01/03/2026
 **/
import { createElement } from "@lwc/engine-dom";
import ResumeBuilder, {
  reduceError,
  NO_ANSWER_MESSAGE,
  NO_RESUME_MESSAGE,
  PHONE_HINT,
  PHONE_SHORT,
  PHONE_NO_HEADER
} from "c/resumeBuilder";
import getResume from "@salesforce/apex/ResumeController.getResume";
import { loadScript } from "lightning/platformResourceLoader";
import { trackEvent } from "c/analyticsService";
import {
  buildViewModel,
  buildLines,
  toAtsText,
  writePdf,
  shortCertName,
  employerLabel,
  phoneText,
  PHONE_MAX,
  pdfFileName,
  pdfTitle
} from "../resumeFormat";
import {
  RESUME_LAYOUT,
  PREVIEW_PX_PER_PT,
  previewStyle
} from "../resumeLayout";

jest.mock(
  "@salesforce/apex/ResumeController.getResume",
  () => {
    const { createApexTestWireAdapter } = require("@salesforce/sfdx-lwc-jest");
    return { default: createApexTestWireAdapter(jest.fn()) };
  },
  { virtual: true }
);

// c/analyticsService is mocked so the bundle tests on its own.
jest.mock(
  "c/analyticsService",
  () => ({
    __esModule: true,
    trackEvent: jest.fn(),
    EVENTS: { RESUME_DOWNLOADED: "resume_downloaded" }
  }),
  { virtual: true }
);

// config/jest.config.js maps every lightning/* import to one universal mock file, so
// mocking platformResourceLoader mocks lightning-card and the rest too. Keep the real
// mock component as the default export and add the loader functions beside it.
jest.mock("lightning/platformResourceLoader", () => {
  const universal = jest.requireActual("lightning/platformResourceLoader");
  return {
    __esModule: true,
    default: universal.default,
    loadScript: jest.fn(),
    loadStyle: jest.fn()
  };
});

const RESUME = {
  persona: "Architect",
  summary: "Design platforms that last.",
  header: {
    name: "Ryan Bumstead",
    title: "Salesforce Technical Architect",
    linkedInUrl: "https://www.linkedin.com/in/example",
    gitHubUrl: "https://github.com/rdbumstead",
    trailheadUrl: null,
    portfolioUrl: "https://ryanbumstead.com"
  },
  roles: [
    {
      id: "a01000000000001AAA",
      title: "Technical Architect",
      employer: "Acme",
      startDate: "2023-04-01",
      endDate: null,
      isCurrent: true,
      isRemote: true,
      highlights: ["Led the integration layer.", "Built the CI pipeline."]
    },
    {
      id: "a01000000000002AAA",
      title: "Developer",
      employer: "Globex",
      startDate: "2020-01-01",
      endDate: "2023-03-31",
      isCurrent: false,
      isRemote: false,
      highlights: ["Shipped Lightning components."]
    }
  ],
  skillGroups: [{ category: "Platform", skills: ["Apex", "LWC"] }],
  certifications: [
    {
      name: "Application Architect",
      issuer: "Salesforce",
      dateValue: "2024-06-15",
      detail: null
    }
  ],
  education: [
    {
      name: "BSc",
      issuer: "State University",
      dateValue: "2015-05-20",
      detail: "Computer Science"
    }
  ]
};

// Past roles with no highlights fold into the Earlier roles line.
const EARLIER = [
  {
    id: "a01000000000003AAA",
    title: "Support Analyst",
    employer: "Initech",
    startDate: "2014-07-03",
    endDate: "2015-12-31",
    isCurrent: false,
    isRemote: false,
    highlights: []
  },
  {
    id: "a01000000000004AAA",
    title: "Technician",
    employer: "Fiserv, Inc",
    startDate: "2016-01-01",
    endDate: "2016-10-03",
    isCurrent: false,
    isRemote: false,
    highlights: null
  }
];

// A stored value with plus signs in the query string, which must survive as plus signs.
const VERIFY_URL =
  "https://trailhead.salesforce.com/en/credentials/certification-detail-print/?searchString=9mtUhy8GnfeJ+wZ2qMHSoTtn5Li90a2pHeJQ9ycm+2M7cecsvBBbSOauy5RarT+M";

const CERTS = [
  {
    name: "Salesforce Certified AI Associate",
    issuer: "Salesforce",
    dateValue: "2024-07-22",
    detail: null,
    isRetired: true
  },
  {
    name: "Salesforce Certified Platform Administrator",
    issuer: "Salesforce",
    dateValue: "2024-06-19",
    detail: null,
    isRetired: false
  },
  {
    name: "Salesforce Certified Data 360 Consultant",
    issuer: "Salesforce",
    dateValue: "2025-03-17",
    detail: null,
    isRetired: false
  }
];

const flushPromises = () => new Promise((resolve) => process.nextTick(resolve));

function createComponent() {
  const element = createElement("c-resume-builder", { is: ResumeBuilder });
  document.body.appendChild(element);
  return element;
}

function query(element, selector) {
  return element.shadowRoot.querySelector(selector);
}

function queryAll(element, selector) {
  return Array.from(element.shadowRoot.querySelectorAll(selector));
}

function button(element, cssClass) {
  return query(element, `button.${cssClass}`);
}

/**
 * A stand in for a jsPDF document: letter size in points, text measured at half the font
 * size per character, and every call recorded in order.
 */
function fakeDoc() {
  const state = { size: 10, font: "", style: "" };
  const handlers = {};
  const annots = [];
  const doc = {
    // Enough of jsPDF's internal API for the PDF tagger, which the download turns on.
    internal: {
      pageSize: { getWidth: () => 612, getHeight: () => 792 },
      events: {
        subscribe: (name, handler) => {
          handlers[name] = handler;
        }
      },
      write: jest.fn(),
      getCurrentPageInfo: () => ({ pageNumber: doc.pages }),
      newAdditionalObject: () => {
        const added = { objId: 100 + annots.length, content: "" };
        annots.push(added);
        return added;
      }
    },
    getNumberOfPages: () => doc.pages,
    // The link annotations the tagger writes, as [text, url] in page order.
    linkAnnotations: () => {
      for (let page = 1; page <= doc.pages; page += 1) {
        handlers.putPage({ objId: page, pageNumber: page });
      }
      return annots.map((added) => [
        /\/Contents \(([^)]*)\)/.exec(added.content)[1],
        /\/URI \(([^)]*)\)/.exec(added.content)[1]
      ]);
    },
    drawn: [],
    pages: 1,
    setFont: jest.fn((font, style) => {
      state.font = font;
      state.style = style;
    }),
    setFontSize: jest.fn((size) => {
      state.size = size;
    }),
    getTextWidth: jest.fn((text) => String(text).length * state.size * 0.5),
    setTextColor: jest.fn(),
    setDrawColor: jest.fn(),
    setLineWidth: jest.fn(),
    line: jest.fn(),
    text: jest.fn((text, x, y) => {
      doc.drawn.push({ text, x, y, page: doc.pages, ...state });
    }),
    textWithLink: jest.fn((text, x, y, options) => {
      doc.drawn.push({
        text,
        x,
        y,
        page: doc.pages,
        url: options.url,
        ...state
      });
      return text.length;
    }),
    addPage: jest.fn(() => {
      doc.pages += 1;
    }),
    addFileToVFS: jest.fn(),
    addFont: jest.fn(),
    setProperties: jest.fn(),
    setLanguage: jest.fn(),
    save: jest.fn()
  };
  return doc;
}

function fontResponse(ok = true) {
  return Promise.resolve({
    ok,
    status: ok ? 200 : 404,
    arrayBuffer: () => Promise.resolve(new Uint8Array([65, 66, 67]).buffer)
  });
}

describe("c-resume-builder", () => {
  let jsPdfInstance;

  beforeEach(() => {
    jsPdfInstance = fakeDoc();
    window.jspdf = { jsPDF: jest.fn(() => jsPdfInstance) };
    loadScript.mockReset();
    loadScript.mockResolvedValue();
    global.fetch = jest.fn(() => fontResponse());
  });

  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    delete window.jspdf;
    delete global.fetch;
    jest.clearAllMocks();
  });

  it("shows the loading state until the wire returns", async () => {
    const element = createComponent();
    await flushPromises();

    expect(query(element, ".loading-state")).not.toBeNull();
    expect(query(element, ".resume-name")).toBeNull();
  });

  it("wires getResume with the default Architect persona", async () => {
    createComponent();
    await flushPromises();

    expect(getResume.getLastConfig()).toEqual({ persona: "Architect" });
  });

  describe("contact details", () => {
    const EMAIL = "ryan@ryanbumstead.com";
    const options = { includeHeader: true, includeSkills: true };

    async function typePhone(element, value) {
      const box = query(element, ".copy-phone");
      box.value = value;
      box.dispatchEvent(new CustomEvent("input"));
      box.dispatchEvent(new CustomEvent("change"));
      await flushPromises();
      return box;
    }

    const linkTexts = (element) =>
      queryAll(element, ".resume-links a").map((a) => a.textContent);

    it("opens the header links with my public email on every focus, in the PDF and the plain text too", async () => {
      ["Engineer", "Architect", "Consultant"].forEach((persona) => {
        const model = buildViewModel({ ...RESUME, persona }, options);
        expect(model.header.links[0]).toMatchObject({
          label: EMAIL,
          url: `mailto:${EMAIL}`
        });
        expect(toAtsText(buildLines(model))).toContain(`Email: ${EMAIL}`);
        const trace = [];
        writePdf(fakeDoc(), model, { family: "Inter", trace });
        expect(trace.find((piece) => piece.kind === "link").text).toBe(EMAIL);
      });

      const element = createComponent();
      getResume.emit(RESUME);
      await flushPromises();
      const row = queryAll(element, ".resume-links a");
      const [email, profile] = row;
      expect(email.href).toBe(`mailto:${EMAIL}`);
      // A mail link opens the mail app in place, and a profile opens a new tab.
      expect(email.target).toBe("");
      expect(profile.target).toBe("_blank");
      // My own pages open in place.
      const own = row.filter(
        (a) => new URL(a.href).origin === "https://ryanbumstead.com"
      );
      expect(own.map((a) => a.textContent)).toEqual(["Portfolio", "Contact"]);
      own.forEach((a) => {
        expect(a.target).toBe("");
        expect(a.hasAttribute("rel")).toBe(false);
      });
      expect(linkTexts(element)).toContain("Contact");
    });

    it("puts a typed phone number on this copy, in place of the Contact link", async () => {
      const element = createComponent();
      getResume.emit(RESUME);
      await flushPromises();
      expect(element.shadowRoot.textContent).not.toContain("014-2424");

      await typePhone(element, "(555) 014-2424");

      expect(linkTexts(element).slice(0, 2)).toEqual([EMAIL, "(555) 014-2424"]);
      expect(linkTexts(element)).not.toContain("Contact");
      expect(queryAll(element, ".resume-links a")[1].href).toBe(
        "tel:5550142424"
      );

      // It survives a change of focus, and clearing the box takes it off again.
      query(element, ".persona-picker").value = "Engineer";
      query(element, ".persona-picker").dispatchEvent(
        new CustomEvent("change")
      );
      getResume.emit({ ...RESUME, persona: "Engineer" });
      await flushPromises();
      expect(linkTexts(element)).toContain("(555) 014-2424");
      await typePhone(element, "");
      expect(linkTexts(element)).toContain("Contact");
      expect(element.shadowRoot.textContent).not.toContain("014-2424");
    });

    it("never stores the number or sends it with the download event", async () => {
      const setItem = jest.spyOn(Storage.prototype, "setItem");
      const writeText = jest.fn().mockResolvedValue(undefined);
      Object.defineProperty(navigator, "clipboard", {
        value: { writeText },
        configurable: true
      });
      const element = createComponent();
      getResume.emit(RESUME);
      await flushPromises();
      const box = await typePhone(element, "+1 555 014 2424");
      expect(box.getAttribute("autocomplete")).toBe("off");

      query(element, ".copy-ats").click();
      await flushPromises();

      expect(writeText.mock.calls[0][0]).toContain("Phone: +1 555 014 2424");
      expect(trackEvent).toHaveBeenCalled();
      expect(JSON.stringify(trackEvent.mock.calls)).not.toContain("014");
      expect(setItem).not.toHaveBeenCalled();
      expect(getResume.getLastConfig()).toEqual({ persona: "Architect" });
      setItem.mockRestore();
    });

    it("leaves a number that is too short off the resume and says so", async () => {
      const element = createComponent();
      getResume.emit(RESUME);
      await flushPromises();
      expect(query(element, ".phone-field p").textContent).toBe(PHONE_HINT);

      const box = await typePhone(element, "555");
      expect(linkTexts(element)).toContain("Contact");
      expect(query(element, ".phone-field .nc-error").textContent).toBe(
        PHONE_SHORT
      );
      expect(box.getAttribute("aria-invalid")).toBe("true");

      await typePhone(element, "555 014 2424");
      expect(query(element, ".phone-field .nc-error")).toBeNull();
    });

    it("turns the box off while the header is off", async () => {
      const element = createComponent();
      getResume.emit(RESUME);
      await flushPromises();
      const toggle = query(element, '[data-field="includeHeader"]');
      toggle.checked = false;
      toggle.dispatchEvent(new CustomEvent("change"));
      await flushPromises();
      expect(query(element, ".copy-phone").disabled).toBe(true);
      expect(query(element, ".phone-field p").textContent).toBe(
        PHONE_NO_HEADER
      );
      expect(
        toAtsText(
          buildLines(
            buildViewModel(RESUME, {
              includeHeader: false,
              phone: "555 014 2424"
            })
          )
        )
      ).not.toMatch(/Email|Phone/);
    });

    it("keeps only the characters of a phone number, on one line and to a length", () => {
      expect(phoneText(" 555\n014  2424 ")).toBe("555 014 2424");
      expect(phoneText("<b>5550142424</b>")).toBe("5550142424");
      expect(phoneText("call me")).toBe("");
      expect(phoneText(null)).toBe("");
      expect(phoneText("1".repeat(40))).toHaveLength(PHONE_MAX);
    });
  });

  it("leaves Contact out of the header links when there is no portfolio URL", async () => {
    const element = createComponent();
    getResume.emit({
      ...RESUME,
      header: { ...RESUME.header, portfolioUrl: null }
    });
    await flushPromises();

    expect(
      queryAll(element, ".resume-links a").map((a) => a.textContent)
    ).toEqual(["ryan@ryanbumstead.com", "LinkedIn", "GitHub"]);
  });

  it("renders the header, roles, skills, certifications and education", async () => {
    const element = createComponent();
    getResume.emit(RESUME);
    await flushPromises();

    expect(query(element, ".loading-state")).toBeNull();
    expect(query(element, ".resume-name").textContent).toBe("Ryan Bumstead");
    expect(query(element, ".resume-title").textContent).toBe(
      "Salesforce Technical Architect"
    );
    expect(queryAll(element, ".resume-links a").map((a) => a.href)).toEqual([
      "mailto:ryan@ryanbumstead.com",
      "https://www.linkedin.com/in/example",
      "https://github.com/rdbumstead",
      "https://ryanbumstead.com/",
      "https://ryanbumstead.com/contact"
    ]);
    expect(query(element, ".resume-objective").textContent.trim()).toBe(
      "Design platforms that last."
    );

    const roles = queryAll(element, ".resume-role");
    expect(roles).toHaveLength(2);
    expect(roles[0].querySelector(".role-heading").textContent).toBe(
      "Technical Architect"
    );
    expect(roles[0].querySelector(".role-employer").textContent.trim()).toBe(
      "Acme"
    );
    expect(roles[0].querySelector(".role-dates").textContent).toBe(
      "Apr 2023 - Present | Remote"
    );
    expect(roles[1].querySelector(".role-dates").textContent).toBe(
      "Jan 2020 - Mar 2023"
    );
    // Title and dates share one row.
    expect(
      roles[0].querySelector(".role-row .role-heading + .role-dates")
    ).not.toBeNull();
    expect(
      queryAll(element, ".role-highlight").map((li) => li.textContent.trim())
    ).toEqual([
      "Led the integration layer.",
      "Built the CI pipeline.",
      "Shipped Lightning components."
    ]);

    expect(query(element, ".skill-group").textContent).toContain("Apex, LWC");
    expect(
      query(element, ".certification-line")
        .textContent.replace(/\s+/g, " ")
        .trim()
    ).toBe("Salesforce: Application Architect (2024)");
    expect(query(element, ".education").textContent).toBe(
      "BSc, Computer Science, State University, May 2015"
    );
    expect(query(element, ".earlier-roles")).toBeNull();
  });

  it("offers the personas under Tailor for, without the Technical Architect title", async () => {
    const element = createComponent();
    getResume.emit(RESUME);
    await flushPromises();

    const picker = query(element, "select.persona-picker");
    const label = query(element, `label[for="${picker.id}"]`);
    expect(label.textContent.trim()).toBe("Tailor for");
    expect(
      Array.from(picker.options).map((option) => option.textContent.trim())
    ).toEqual([
      "Salesforce Engineer",
      "Platform Architect",
      "Solution Consultant"
    ]);
    expect(picker.value).toBe("Architect");
    expect(picker.classList.contains("nc-control")).toBe(true);
  });

  it("re-wires with the new persona when the picker changes", async () => {
    const element = createComponent();
    getResume.emit(RESUME);
    await flushPromises();

    const picker = query(element, "select.persona-picker");
    picker.value = "Engineer";
    picker.dispatchEvent(new CustomEvent("change"));
    await flushPromises();

    expect(getResume.getLastConfig()).toEqual({ persona: "Engineer" });
    expect(query(element, ".loading-state")).not.toBeNull();

    getResume.emit({ ...RESUME, persona: "Engineer", roles: [] });
    await flushPromises();
    expect(queryAll(element, ".resume-role")).toHaveLength(0);
    expect(query(element, ".resume-name")).not.toBeNull();
  });

  it("makes the PDF once when the address ends in #download, then drops the hash", async () => {
    window.history.replaceState(null, "", "/resume?from=home#download");
    const element = createComponent();
    expect(window.location.hash).toBe("#download");
    getResume.emit(RESUME);
    await flushPromises();
    await flushPromises();
    expect(window.location.hash).toBe("");
    expect(window.location.search).toBe("?from=home");
    expect(jsPdfInstance.save).toHaveBeenCalledTimes(1);
    getResume.emit({ ...RESUME, persona: "Engineer" });
    await flushPromises();
    expect(jsPdfInstance.save).toHaveBeenCalledTimes(1);
    expect(element).not.toBeNull();
    window.history.replaceState(null, "", "/");
  });

  it("has one primary button and no light SLDS theme panel", async () => {
    const element = createComponent();
    getResume.emit(RESUME);
    await flushPromises();

    expect(button(element, "download-pdf").className).toBe(
      "nc-button download-pdf"
    );
    expect(
      button(element, "copy-ats").classList.contains("nc-button_secondary")
    ).toBe(true);
    expect(
      queryAll(element, "button.nc-button").filter(
        (control) => !control.classList.contains("nc-button_secondary")
      )
    ).toHaveLength(1);
    expect(query(element, "lightning-button")).toBeNull();
    expect(query(element, "lightning-combobox")).toBeNull();
    expect(query(element, ".config-panel")).not.toBeNull();
    expect(query(element, '[class*="slds-theme_"]')).toBeNull();
    expect(query(element, '[class*="slds-text-color_"]')).toBeNull();
  });

  it("puts Download PDF first in the settings, ahead of the focus picker and the toggles", async () => {
    const element = createComponent();
    getResume.emit(RESUME);
    await flushPromises();

    const first = query(element, ".config-panel button, .config-panel select");
    expect(first.classList.contains("download-pdf")).toBe(true);
    const picker = query(element, ".persona-picker");
    expect(
      button(element, "download-pdf").compareDocumentPosition(picker) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
  });

  it("puts the layout spec on the paper, so it stays white in both themes", async () => {
    const element = createComponent();
    getResume.emit(RESUME);
    await flushPromises();

    const style = query(element, ".preview-paper").getAttribute("style");
    expect(style).toContain(`--resume-paper: ${RESUME_LAYOUT.colors.paper}`);
    expect(style).toContain(`--resume-ink: ${RESUME_LAYOUT.colors.ink}`);
    expect(style).toContain(
      `--resume-name-size: ${RESUME_LAYOUT.type.name.size * PREVIEW_PX_PER_PT}px`
    );
    expect(style).toContain("--resume-name-weight: 700");
    expect(RESUME_LAYOUT.colors.paper).toBe("#ffffff");
  });

  it("shows the controller message in the error state", async () => {
    const element = createComponent();
    getResume.error({
      message: "Invalid persona. Valid values: Engineer, Architect, Consultant"
    });
    await flushPromises();

    const errorState = query(element, ".error-state");
    expect(errorState).not.toBeNull();
    expect(errorState.textContent).toContain(
      "Invalid persona. Valid values: Engineer, Architect, Consultant"
    );
    expect(button(element, "download-pdf").disabled).toBe(true);
  });

  it("says what happened in place of the platform's raw failure text", async () => {
    const element = createComponent();
    getResume.error({ message: "Failed to get error from response" });
    await flushPromises();

    const errorState = query(element, ".error-state");
    expect(errorState.textContent).toContain("The resume could not be loaded.");
    expect(errorState.textContent).toContain(NO_ANSWER_MESSAGE);
    expect(errorState.textContent).not.toContain("Failed to get error");
    expect(query(element, ".empty-state")).toBeNull();
  });

  it("never shows the empty state when the call answers with no resume", async () => {
    const element = createComponent();
    getResume.emit(null);
    await flushPromises();

    expect(query(element, ".empty-state")).toBeNull();
    expect(query(element, ".error-state").textContent).toContain(
      NO_RESUME_MESSAGE
    );
    expect(button(element, "download-pdf").disabled).toBe(true);
  });

  it("reduces errors to the controller's message or a plain sentence", () => {
    expect(reduceError(null)).toBe("");
    expect(reduceError({ body: { message: "Invalid persona." } })).toBe(
      "Invalid persona."
    );
    expect(
      reduceError({ body: [{ message: "One" }, {}, { message: "Two" }] })
    ).toBe("One, Two");
    expect(reduceError({ body: [] })).toBe(NO_ANSWER_MESSAGE);
    expect(reduceError({})).toBe(NO_ANSWER_MESSAGE);
    expect(reduceError({ message: "  " }, "Try again.")).toBe("Try again.");
    expect(
      reduceError({ body: { message: "Failed to get error from response" } })
    ).toBe(NO_ANSWER_MESSAGE);
  });

  it("shows the empty state when the resume has no content", async () => {
    const element = createComponent();
    getResume.emit({
      persona: "Consultant",
      header: null,
      roles: [],
      skillGroups: [],
      certifications: [],
      education: []
    });
    await flushPromises();

    expect(query(element, ".empty-state")).not.toBeNull();
    expect(button(element, "copy-ats").disabled).toBe(true);
  });

  it("hides the header and skills when the toggles are off", async () => {
    const element = createComponent();
    getResume.emit(RESUME);
    await flushPromises();

    const toggles = queryAll(element, "input.toggle-input");
    expect(toggles).toHaveLength(2);
    toggles.forEach((toggle) => {
      expect(toggle.checked).toBe(true);
      toggle.checked = false;
      toggle.dispatchEvent(new CustomEvent("change"));
    });
    await flushPromises();

    expect(query(element, ".resume-name")).toBeNull();
    expect(query(element, ".resume-skills")).toBeNull();
    expect(queryAll(element, ".resume-role")).toHaveLength(2);
  });

  it("labels each include toggle with a native label around its checkbox", async () => {
    const element = createComponent();
    getResume.emit(RESUME);
    await flushPromises();

    const labels = queryAll(element, "label.toggle");
    expect(labels.map((label) => label.textContent.trim())).toEqual([
      "Include header and summary",
      "Include skills"
    ]);
    labels.forEach((label) =>
      expect(label.querySelector('input[type="checkbox"]')).not.toBeNull()
    );
    expect(queryAll(element, "lightning-input")).toHaveLength(0);
  });

  it("brings the header and skills back when the toggles are switched on again", async () => {
    const element = createComponent();
    getResume.emit(RESUME);
    await flushPromises();

    const toggles = queryAll(element, "input.toggle-input");
    toggles.forEach((toggle) => {
      toggle.checked = false;
      toggle.dispatchEvent(new CustomEvent("change"));
    });
    await flushPromises();
    expect(query(element, ".resume-name")).toBeNull();
    toggles.forEach((toggle) => {
      toggle.checked = true;
      toggle.dispatchEvent(new CustomEvent("change"));
    });
    await flushPromises();
    expect(query(element, ".resume-name")).not.toBeNull();
    expect(query(element, ".resume-skills")).not.toBeNull();
  });

  it("does not load jsPDF or the fonts until the download button is clicked", async () => {
    const element = createComponent();
    getResume.emit(RESUME);
    await flushPromises();

    expect(loadScript).not.toHaveBeenCalled();
    expect(global.fetch).not.toHaveBeenCalled();

    button(element, "download-pdf").click();
    await flushPromises();
    await flushPromises();

    expect(loadScript).toHaveBeenCalledTimes(1);
    expect(loadScript.mock.calls[0][1]).toBe("jsPDF_Library");
    expect(global.fetch.mock.calls.map((call) => call[0])).toEqual([
      "Portfolio_Fonts/inter-latin-400-normal.ttf",
      "Portfolio_Fonts/inter-latin-700-normal.ttf"
    ]);
    expect(window.jspdf.jsPDF).toHaveBeenCalledWith({
      unit: "pt",
      format: "letter",
      compress: true
    });
    expect(jsPdfInstance.addFileToVFS).toHaveBeenCalledWith(
      "inter-latin-400-normal.ttf",
      "QUJD"
    );
    expect(jsPdfInstance.addFont).toHaveBeenCalledWith(
      "inter-latin-700-normal.ttf",
      "Inter",
      "bold"
    );
    expect(jsPdfInstance.setFont).toHaveBeenCalledWith("Inter", "normal");
    expect(jsPdfInstance.save).toHaveBeenCalledWith(
      "Ryan_Bumstead_Resume_Architect.pdf"
    );
    const written = jsPdfInstance.drawn.map((piece) => piece.text);
    expect(written).toContain("Ryan Bumstead");
    expect(written).toContain("EXPERIENCE");
    expect(written).toContain("Led the integration layer.");
    expect(written).toContain("SUMMARY");
    expect(query(element, ".export-message").textContent).toContain(
      "PDF downloaded."
    );
    expect(trackEvent).toHaveBeenCalledWith("resume_downloaded", {
      persona: "Architect",
      format: "pdf"
    });

    button(element, "download-pdf").click();
    await flushPromises();
    await flushPromises();
    expect(loadScript).toHaveBeenCalledTimes(1);
    expect(global.fetch).toHaveBeenCalledTimes(2);
    expect(jsPdfInstance.save).toHaveBeenCalledTimes(2);
  });

  it("sets the PDF title and language, and names the file for the chosen focus", async () => {
    const element = createComponent();
    getResume.emit(RESUME);
    await flushPromises();
    button(element, "download-pdf").click();
    await flushPromises();
    await flushPromises();
    expect(jsPdfInstance.setProperties).toHaveBeenCalledWith({
      title: "Ryan Bumstead resume, Platform Architect"
    });
    expect(jsPdfInstance.setLanguage).toHaveBeenCalledWith("en");

    const picker = query(element, "select.persona-picker");
    picker.value = "Consultant";
    picker.dispatchEvent(new CustomEvent("change"));
    await flushPromises();
    getResume.emit({ ...RESUME, persona: "Consultant" });
    await flushPromises();
    button(element, "download-pdf").click();
    await flushPromises();
    await flushPromises();
    expect(jsPdfInstance.setProperties).toHaveBeenLastCalledWith({
      title: "Ryan Bumstead resume, Solution Consultant"
    });
    expect(jsPdfInstance.save).toHaveBeenLastCalledWith(
      "Ryan_Bumstead_Resume_Consultant.pdf"
    );
  });

  it("still writes the PDF in the fallback font when the fonts cannot be fetched", async () => {
    global.fetch = jest.fn(() => fontResponse(false));
    const element = createComponent();
    getResume.emit(RESUME);
    await flushPromises();

    button(element, "download-pdf").click();
    await flushPromises();
    await flushPromises();

    expect(jsPdfInstance.addFont).not.toHaveBeenCalled();
    expect(jsPdfInstance.setFont).toHaveBeenCalledWith("helvetica", "bold");
    expect(jsPdfInstance.save).toHaveBeenCalledTimes(1);

    // The next click tries the fonts again.
    global.fetch = jest.fn(() => fontResponse());
    button(element, "download-pdf").click();
    await flushPromises();
    await flushPromises();
    expect(global.fetch).toHaveBeenCalledTimes(2);
    expect(jsPdfInstance.addFont).toHaveBeenCalledTimes(2);
  });

  describe("the skills cap", () => {
    const names = (count, prefix) =>
      Array.from({ length: count }, (_, index) => prefix + (index + 1));
    const LONG = {
      ...RESUME,
      skillGroups: [
        { category: "A", skills: names(9, "a skill as long as ") },
        { category: "B", skills: ["b1"] },
        { category: "C", skills: names(6, "c") },
        { category: "D", skills: names(2, "d") },
        { category: "E", skills: names(5, "e") },
        { category: "F", skills: names(5, "f") },
        { category: "G", skills: names(5, "g") },
        { category: "H", skills: names(5, "h") }
      ]
    };

    it("prints every category, each cut to what fits on one line, in the read's order", () => {
      expect(RESUME_LAYOUT.skills).toEqual({ lineChars: 98 });
      const model = buildViewModel(LONG, {
        includeHeader: true,
        includeSkills: true
      });
      expect(model.skillGroups.map((group) => group.category)).toEqual([
        "A",
        "B",
        "C",
        "D",
        "E",
        "F",
        "G",
        "H"
      ]);
      model.skillGroups.forEach((group) =>
        expect((group.labelText + group.skillsText).length).toBeLessThanOrEqual(
          RESUME_LAYOUT.skills.lineChars
        )
      );
      expect(model.skillGroups[0].skillsText).toBe(
        LONG.skillGroups[0].skills.slice(0, 4).join(", ")
      );
      expect(model.skillGroups[1].skillsText).toBe("b1");
      expect(model.skillCount).toBe(4 + 1 + 6 + 2 + 5 + 5 + 5 + 5);
    });

    it("fills a line to the last character and always prints the first skill", () => {
      const limit = RESUME_LAYOUT.skills.lineChars;
      // "One: " is 5 characters and ", " is 2, so these two fill the line exactly.
      const first = "x".repeat(50);
      const exact = "y".repeat(limit - 57);
      const shown = (skills) =>
        buildViewModel(
          { ...RESUME, skillGroups: [{ category: "One", skills }] },
          { includeHeader: true, includeSkills: true }
        ).skillGroups[0].skillsText;
      expect(shown([first, exact])).toBe(`${first}, ${exact}`);
      // One character more drops the second, and a short third never jumps ahead of it.
      expect(shown([first, `${exact}y`, "z"])).toBe(first);
      const long = "w".repeat(limit + 20);
      expect(shown([long, "z"])).toBe(long);
    });

    it("gives the preview, the ATS text and the PDF the same skills", async () => {
      const model = buildViewModel(LONG, {
        includeHeader: true,
        includeSkills: true
      });
      const ats = toAtsText(buildLines(model));
      const line = `A: ${model.skillGroups[0].skillsText}`;
      expect(ats).toContain(line);
      expect(ats).not.toContain("a skill as long as 5");
      expect(ats).toContain("H: h1, h2, h3, h4, h5");
      const trace = [];
      writePdf(fakeDoc(), model, { family: "Inter", trace });
      const pdf = trace.filter((piece) => piece.kind === "skill");
      const drawn = pdf.map((piece) => piece.text).join(" ");
      expect(drawn).toContain("a skill as long as 1, a skill as long as 2");
      expect(drawn).not.toContain("a skill as long as 5");
      expect(drawn).toContain("h1, h2");
    });

    it("drops a group left with no skills and keeps a short group whole", () => {
      const model = buildViewModel(
        {
          ...RESUME,
          skillGroups: [
            { category: "Empty", skills: [] },
            { category: "One", skills: ["Apex"] }
          ]
        },
        { includeHeader: true, includeSkills: true }
      );
      expect(model.skillGroups.map((group) => group.category)).toEqual(["One"]);
    });
  });

  describe("selected projects", () => {
    const PROJECTS = {
      ...RESUME,
      projects: [
        {
          name: "Release tool (Open Source)",
          highlights: [
            "Designed and built it in Go.",
            " ",
            "Signs each deploy."
          ],
          url: "https://example.com/release-tool"
        },
        { name: "No page", highlights: ["It has no page."], url: null },
        { name: "No bullets", highlights: [" "], url: "https://example.com/n" },
        { name: "Missing bullets", url: null },
        { name: "", highlights: ["No name."], url: null },
        {
          name: "Odd link",
          highlights: ["Its address is not a web one."],
          url: "ftp://example.com/x"
        }
      ]
    };
    const options = { includeHeader: true, includeSkills: true };

    it("prints each project after the experience, its heading linked and its bullets under it", async () => {
      const element = createComponent();
      getResume.emit(PROJECTS);
      await flushPromises();

      const titles = queryAll(element, ".section-title").map(
        (node) => node.textContent
      );
      expect(titles.indexOf("Selected projects")).toBe(
        titles.indexOf("Experience") + 1
      );
      const entries = queryAll(element, ".resume-project");
      expect(entries).toHaveLength(3);
      const link = entries[0].querySelector(".project-link");
      expect(link.href).toBe("https://example.com/release-tool");
      expect(link.rel).toBe("noopener noreferrer");
      // The new tab note is for screen readers only, so it is taken out of the visible line.
      const note = link.querySelector(".slds-assistive-text");
      expect(note.textContent).toBe("(opens in a new tab)");
      expect(link.textContent.replace(note.textContent, "").trim()).toBe(
        "Release tool (Open Source)"
      );
      expect(
        Array.from(entries[0].querySelectorAll("li")).map((node) =>
          node.textContent.trim()
        )
      ).toEqual(["Designed and built it in Go.", "Signs each deploy."]);
      // A project with no page, or an address that is not http or https, has a plain heading.
      expect(entries[1].querySelector("a")).toBeNull();
      expect(entries[1].querySelector(".project-name").textContent.trim()).toBe(
        "No page"
      );
      expect(entries[2].querySelector("a")).toBeNull();
      expect(query(element, ".print-summary").textContent).toContain(
        "3 projects"
      );

      // A page of my own site opens in place, and a longer host that starts the same does not.
      getResume.emit({
        ...PROJECTS,
        projects: [
          {
            name: "Mine",
            highlights: ["A."],
            url: "https://ryanbumstead.com/glassops"
          },
          {
            name: "Not mine",
            highlights: ["B."],
            url: "https://ryanbumstead.com.example.com/x"
          }
        ]
      });
      await flushPromises();
      const [mine, other] = queryAll(element, ".project-link");
      expect(mine.href).toBe("https://ryanbumstead.com/glassops");
      expect(mine.hasAttribute("target")).toBe(false);
      expect(mine.hasAttribute("rel")).toBe(false);
      expect(mine.textContent.trim()).toBe("Mine");
      expect(other.target).toBe("_blank");
      expect(other.rel).toBe("noopener noreferrer");
      expect(other.textContent).toContain("(opens in a new tab)");
    });

    it("gives the ATS text and the PDF the same projects, with a clickable heading", () => {
      const model = buildViewModel(PROJECTS, options);
      const ats = toAtsText(buildLines(model));
      expect(ats).toContain(
        "SELECTED PROJECTS\nRelease tool (Open Source) | https://example.com/release-tool\n- Designed and built it in Go.\n- Signs each deploy.\n\nNo page\n- It has no page."
      );
      const trace = [];
      const doc = fakeDoc();
      writePdf(doc, model, { family: "Inter", trace });
      const drawn = trace.filter(
        (piece) =>
          piece.section === "Selected projects" && piece.kind !== "marker"
      );
      expect(drawn.map((piece) => [piece.kind, piece.text])).toEqual([
        ["section", "SELECTED PROJECTS"],
        ["project-link", "Release tool (Open Source)"],
        ["bullet", "Designed and built it in Go."],
        ["bullet", "Signs each deploy."],
        ["project", "No page"],
        ["bullet", "It has no page."],
        ["project", "Odd link"],
        ["bullet", "Its address is not a web one."]
      ]);
    });

    it("prints no section when the read has no projects", () => {
      const withNone = buildViewModel({ ...RESUME, projects: [] }, options);
      const withoutKey = buildViewModel(RESUME, options);
      [withNone, withoutKey].forEach((model) => {
        expect(model.hasProjects).toBe(false);
        expect(model.sections.map((section) => section.key)).not.toContain(
          "projects"
        );
      });
    });
  });

  it("tags the downloaded PDF and gives it its title", async () => {
    const element = createComponent();
    getResume.emit(RESUME);
    await flushPromises();
    button(element, "download-pdf").click();
    await flushPromises();
    await flushPromises();
    // The tagger writes marked content into the page stream and a link annotation per link.
    expect(jsPdfInstance.internal.write).toHaveBeenCalledWith(
      expect.stringContaining("BDC")
    );
    expect(jsPdfInstance.linkAnnotations().length).toBeGreaterThan(0);
  });

  it("leaves the skills out of the PDF when the toggle is off", async () => {
    const element = createComponent();
    getResume.emit(RESUME);
    await flushPromises();

    const skillsToggle = query(
      element,
      'input.toggle-input[data-field="includeSkills"]'
    );
    skillsToggle.checked = false;
    skillsToggle.dispatchEvent(new CustomEvent("change"));
    await flushPromises();

    button(element, "download-pdf").click();
    await flushPromises();
    await flushPromises();

    const written = jsPdfInstance.drawn.map((piece) => piece.text);
    expect(written).not.toContain("SKILLS");
    expect(written).toContain("CERTIFICATIONS");
  });

  it("reports a failed jsPDF load and retries on the next click", async () => {
    loadScript.mockRejectedValueOnce(new Error("blocked"));
    const element = createComponent();
    getResume.emit(RESUME);
    await flushPromises();

    button(element, "download-pdf").click();
    await flushPromises();
    await flushPromises();

    expect(query(element, ".export-error").textContent).toContain(
      "The PDF could not be created."
    );
    expect(jsPdfInstance.save).not.toHaveBeenCalled();
    expect(trackEvent).not.toHaveBeenCalled();

    button(element, "download-pdf").click();
    await flushPromises();
    await flushPromises();
    expect(loadScript).toHaveBeenCalledTimes(2);
    expect(jsPdfInstance.save).toHaveBeenCalledTimes(1);
  });

  it("copies plain text with no tables, under a button named Copy plain text", async () => {
    const writeText = jest.fn().mockResolvedValue();
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true
    });

    const element = createComponent();
    getResume.emit(RESUME);
    await flushPromises();

    expect(button(element, "copy-ats").textContent.trim()).toBe(
      "Copy plain text"
    );
    expect(button(element, "copy-ats").hasAttribute("aria-label")).toBe(false);
    button(element, "copy-ats").click();
    await flushPromises();

    expect(writeText).toHaveBeenCalledTimes(1);
    const text = writeText.mock.calls[0][0];
    expect(text).toBe(
      [
        "Ryan Bumstead",
        "Salesforce Technical Architect",
        "Email: ryan@ryanbumstead.com",
        "LinkedIn: https://www.linkedin.com/in/example",
        "GitHub: https://github.com/rdbumstead",
        "Portfolio: https://ryanbumstead.com",
        "Contact: https://ryanbumstead.com/contact",
        "",
        "SUMMARY",
        "Design platforms that last.",
        "",
        "CERTIFICATIONS",
        "Application Architect, Salesforce, Jun 2024",
        "",
        "EXPERIENCE",
        "Technical Architect | Apr 2023 - Present | Remote",
        "Acme",
        "- Led the integration layer.",
        "- Built the CI pipeline.",
        "",
        "Developer | Jan 2020 - Mar 2023",
        "Globex",
        "- Shipped Lightning components.",
        "",
        "SKILLS",
        "Platform: Apex, LWC",
        "",
        "EDUCATION",
        "BSc, Computer Science, State University, May 2015"
      ].join("\n")
    );
    expect(text).not.toContain("\t");
    expect(text).not.toContain("|  ");
    expect(loadScript).not.toHaveBeenCalled();
    expect(query(element, ".export-message").textContent).toContain(
      "Plain text copied"
    );
    expect(trackEvent).toHaveBeenCalledWith("resume_downloaded", {
      persona: "Architect",
      format: "ats"
    });

    delete navigator.clipboard;
  });

  describe("earlier roles", () => {
    it("folds past roles with no highlights into one line after the other roles", async () => {
      const element = createComponent();
      getResume.emit({ ...RESUME, roles: [...RESUME.roles, ...EARLIER] });
      await flushPromises();

      expect(queryAll(element, ".resume-role")).toHaveLength(2);
      const line = query(element, ".resume-experience .earlier-roles");
      expect(line.querySelector(".item-label").textContent.trim()).toBe(
        "Earlier roles:"
      );
      expect(line.textContent.replace(/\s+/g, " ").trim()).toBe(
        "Earlier roles: Technician, Fiserv, Inc (2016) · Support Analyst, Initech (2014 to 2015)"
      );
      const lastRole = queryAll(element, ".resume-role")[1];
      expect(
        lastRole.compareDocumentPosition(line) &
          Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy();
    });

    it("keeps a current role with no highlights as a role and names it for me to tag", () => {
      const model = buildViewModel(
        {
          ...RESUME,
          roles: [{ ...RESUME.roles[0], highlights: [] }, ...EARLIER]
        },
        { includeHeader: true, includeSkills: true }
      );
      expect(model.roles.map((role) => role.title)).toEqual([
        "Technical Architect"
      ]);
      expect(model.earlierRoles.count).toBe(2);
      expect(model.bareCurrentRoles).toEqual(["Technical Architect, Acme"]);
    });

    it("puts the same line in the ATS text and the PDF", async () => {
      const writeText = jest.fn().mockResolvedValue();
      Object.defineProperty(navigator, "clipboard", {
        value: { writeText },
        configurable: true
      });
      const element = createComponent();
      getResume.emit({ ...RESUME, roles: [...RESUME.roles, ...EARLIER] });
      await flushPromises();

      button(element, "copy-ats").click();
      await flushPromises();
      const text = writeText.mock.calls[0][0];
      expect(text).toContain(
        "- Shipped Lightning components.\n\nEarlier roles: Technician, Fiserv, Inc (2016) · Support Analyst, Initech (2014 to 2015)\n\nSKILLS"
      );
      delete navigator.clipboard;

      button(element, "download-pdf").click();
      await flushPromises();
      await flushPromises();
      const written = jsPdfInstance.drawn.map((piece) => piece.text);
      expect(written).toContain("Earlier roles:");
    });
  });

  describe("certifications", () => {
    async function render(resume) {
      const element = createComponent();
      getResume.emit(resume);
      await flushPromises();
      return element;
    }

    it("shows no verification link when the URL is not set", async () => {
      const element = await render({ ...RESUME, certifications: CERTS });
      expect(query(element, ".verify-link")).toBeNull();
      expect(queryAll(element, ".certification-line")).toHaveLength(1);
    });

    it("shows no verification link when the URL is not http or https", async () => {
      const element = await render({
        ...RESUME,
        certifications: CERTS,
        // eslint-disable-next-line no-script-url
        credentialVerificationUrl: "javascript:alert(1)"
      });
      expect(query(element, ".verify-link")).toBeNull();
    });

    it("links to the stored URL exactly, plus signs included, in a new tab", async () => {
      const element = await render({
        ...RESUME,
        certifications: CERTS,
        credentialVerificationUrl: VERIFY_URL
      });
      const link = query(element, ".verify-link");
      expect(link).not.toBeNull();
      expect(link.getAttribute("href")).toBe(VERIFY_URL);
      expect(link.getAttribute("href")).toContain("+wZ2q");
      expect(link.getAttribute("target")).toBe("_blank");
      expect(link.getAttribute("rel")).toBe("noopener noreferrer");
      expect(link.textContent).toContain("Verify on Trailhead");
    });

    it("sets one line per issuer, newest first, as short names with their years", async () => {
      const element = await render({ ...RESUME, certifications: CERTS });
      expect(
        queryAll(element, ".certification-line").map((line) =>
          line.textContent.replace(/\s+/g, " ").trim()
        )
      ).toEqual([
        "Salesforce: Data 360 Consultant (2025), Platform Administrator (2024)"
      ]);
      expect(
        queryAll(element, ".issuer-label").map((node) =>
          node.textContent.trim()
        )
      ).toEqual(["Salesforce:"]);
    });

    it("puts the certifications under the summary and before the experience", async () => {
      const element = await render({ ...RESUME, certifications: CERTS });
      expect(
        queryAll(element, ".preview-paper section .section-title").map((node) =>
          node.textContent.trim()
        )
      ).toEqual([
        "Summary",
        "Certifications",
        "Experience",
        "Skills",
        "Education"
      ]);
    });

    it("leads with the focus's headline and falls back to the contact title", async () => {
      const element = await render({
        ...RESUME,
        headline: "Salesforce Engineer"
      });
      expect(query(element, ".resume-title").textContent).toBe(
        "Salesforce Engineer"
      );
      const plain = buildViewModel(RESUME, {
        includeHeader: true,
        includeSkills: true
      });
      expect(plain.header.title).toBe("Salesforce Technical Architect");
      const blank = buildViewModel(
        { ...RESUME, headline: "  " },
        { includeHeader: true, includeSkills: true }
      );
      expect(blank.header.title).toBe("Salesforce Technical Architect");
    });

    it("says what the chosen focus prints under the settings", async () => {
      const element = await render({
        ...RESUME,
        roles: [...RESUME.roles, ...EARLIER],
        certifications: CERTS
      });
      expect(query(element, ".print-summary").textContent).toBe(
        "This resume shows 2 roles, 2 earlier roles on one line, 2 skills, 2 certifications and 1 retired."
      );
    });

    it("puts the retired line after the link, outside the current lines", async () => {
      const element = await render({
        ...RESUME,
        certifications: CERTS,
        credentialVerificationUrl: VERIFY_URL
      });
      const link = query(element, ".verify-link");
      const retired = query(element, ".retired-line");
      expect(retired.querySelector(".retired-label").textContent.trim()).toBe(
        "Retired:"
      );
      expect(retired.textContent.replace(/\s+/g, " ").trim()).toBe(
        "Retired: Salesforce Certified AI Associate (2024)"
      );
      // DOCUMENT_POSITION_FOLLOWING: the retired line comes after the link.
      expect(
        link.compareDocumentPosition(retired) & Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy();
      expect(query(element, ".certification-line").textContent).not.toContain(
        "AI Associate"
      );
    });

    it("shows no Retired heading when nothing is retired", async () => {
      const element = await render({
        ...RESUME,
        certifications: CERTS.filter((cert) => !cert.isRetired),
        credentialVerificationUrl: VERIFY_URL
      });
      expect(query(element, ".retired-line")).toBeNull();
    });

    it("shows no link and no current list when every certification is retired", async () => {
      const element = await render({
        ...RESUME,
        certifications: CERTS.filter((cert) => cert.isRetired),
        credentialVerificationUrl: VERIFY_URL
      });
      expect(query(element, ".verify-link")).toBeNull();
      expect(query(element, ".certification-line")).toBeNull();
      expect(queryAll(element, ".retired-line")).toHaveLength(1);
    });

    it("groups the certifications in the ATS text as the preview does", async () => {
      const writeText = jest.fn().mockResolvedValue();
      Object.defineProperty(navigator, "clipboard", {
        value: { writeText },
        configurable: true
      });
      const element = await render({
        ...RESUME,
        certifications: CERTS,
        credentialVerificationUrl: VERIFY_URL
      });
      button(element, "copy-ats").click();
      await flushPromises();
      const text = writeText.mock.calls[0][0];
      expect(text).toContain(
        [
          "CERTIFICATIONS",
          "Salesforce Certified Data 360 Consultant, Salesforce, Mar 2025",
          "Salesforce Certified Platform Administrator, Salesforce, Jun 2024",
          `Verify on Trailhead: ${VERIFY_URL}`,
          "Retired",
          "Salesforce Certified AI Associate, Jul 2024",
          "",
          "EXPERIENCE"
        ].join("\n")
      );
      delete navigator.clipboard;
    });

    it("makes the header links and Verify on Trailhead clickable in the PDF", async () => {
      const element = await render({
        ...RESUME,
        certifications: CERTS,
        credentialVerificationUrl: VERIFY_URL
      });
      button(element, "download-pdf").click();
      await flushPromises();
      await flushPromises();
      expect(jsPdfInstance.linkAnnotations()).toEqual([
        ["ryan@ryanbumstead.com", "mailto:ryan@ryanbumstead.com"],
        ["LinkedIn", "https://www.linkedin.com/in/example"],
        ["GitHub", "https://github.com/rdbumstead"],
        ["Portfolio", "https://ryanbumstead.com"],
        ["Contact", "https://ryanbumstead.com/contact"],
        ["Verify on Trailhead", VERIFY_URL]
      ]);
      // Side by side on one centred row.
      const ys = new Set(
        jsPdfInstance.drawn
          .filter((piece) =>
            [
              "ryan@ryanbumstead.com",
              "LinkedIn",
              "GitHub",
              "Portfolio",
              "Contact"
            ].includes(piece.text)
          )
          .map((piece) => piece.y)
      );
      expect(ys.size).toBe(1);
    });
  });

  // The drift check: the preview and the PDF come from one model and one layout spec, so they
  // must show the same sections in the same order, the same roles and the same certification
  // groups. A change to one that is not made to the other fails here.
  describe("preview and PDF drift check", () => {
    const FULL = {
      ...RESUME,
      roles: [...RESUME.roles, ...EARLIER],
      certifications: CERTS,
      credentialVerificationUrl: VERIFY_URL
    };

    // The text of a line without its bold label, as the PDF draws the two as separate pieces.
    function withoutLabel(node, labelSelector) {
      const label = node.querySelector(labelSelector);
      const all = node.textContent;
      return (label ? all.replace(label.textContent, "") : all).trim();
    }

    function previewOutline(element) {
      return queryAll(element, ".preview-paper section").map((section) => ({
        title: section.querySelector(".section-title").textContent.trim(),
        roles: Array.from(section.querySelectorAll(".role-heading")).map(
          (node) => node.textContent.trim()
        ),
        dates: Array.from(section.querySelectorAll(".role-dates")).map((node) =>
          node.textContent.trim()
        ),
        bullets: Array.from(section.querySelectorAll(".role-highlight")).map(
          (node) => node.textContent.trim()
        ),
        current: Array.from(
          section.querySelectorAll(".certification-line")
        ).map((node) => withoutLabel(node, ".issuer-label")),
        retired: Array.from(section.querySelectorAll(".retired-line")).map(
          (node) => withoutLabel(node, ".retired-label")
        ),
        hasVerify: section.querySelector(".verify-link") !== null,
        hasRetiredTitle: section.querySelector(".retired-label") !== null
      }));
    }

    function pdfOutline(trace) {
      const sections = [];
      trace.forEach((piece) => {
        if (piece.kind === "section") {
          sections.push({
            title: piece.text,
            roles: [],
            employers: [],
            dates: [],
            bullets: [],
            current: [],
            retired: [],
            hasVerify: false,
            hasRetiredTitle: false
          });
          return;
        }
        const last = sections[sections.length - 1];
        if (!last) {
          return;
        }
        if (piece.kind === "role") last.roles.push(piece.text);
        if (piece.kind === "employer") last.employers.push(piece.text);
        if (piece.kind === "dates") last.dates.push(piece.text);
        if (piece.kind === "bullet") last.bullets.push(piece.text);
        if (piece.kind === "cert") last.current.push(piece.text);
        if (piece.kind === "retired") last.retired.push(piece.text);
        if (piece.kind === "verify") last.hasVerify = true;
        if (piece.kind === "retired-label") last.hasRetiredTitle = true;
      });
      return sections;
    }

    it("draws the same sections, order, roles and certification groups as the preview", async () => {
      const element = createComponent();
      getResume.emit(FULL);
      await flushPromises();

      const model = buildViewModel(FULL, {
        includeHeader: true,
        includeSkills: true
      });
      const trace = [];
      const doc = fakeDoc();
      writePdf(doc, model, { family: "Inter", trace });

      const preview = previewOutline(element);
      // The preview, the PDF and the ATS text open with Summary, then Certifications.
      const pdf = pdfOutline(trace);
      expect(preview.map((section) => section.title)).toEqual([
        "Summary",
        "Certifications",
        "Experience",
        "Skills",
        "Education"
      ]);
      expect(pdf.map((section) => section.title)).toEqual(
        preview.map((section) => section.title.toUpperCase())
      );
      // The PDF draws every role as its title with the dates, then the employer on its own
      // line, so the roles and employers are compared with the model and the rest with the
      // preview.
      pdf.forEach((section, index) => {
        const strip = (outline) => ({
          ...outline,
          roles: [],
          employers: [],
          title: ""
        });
        expect(strip(section)).toEqual(strip({ ...preview[index] }));
      });
      const modelRoles = model.employers.flatMap((group) => group.roles);
      const experience = pdf.find((section) => section.title === "EXPERIENCE");
      expect(experience.roles).toEqual(modelRoles.map((role) => role.title));
      expect(experience.employers).toEqual(
        modelRoles.map((role) => employerLabel(role.employer, role.isPartTime))
      );
      pdf
        .filter((section) => section.title !== "EXPERIENCE")
        .forEach((section) => {
          expect([section.roles, section.employers]).toEqual([[], []]);
        });

      // The trace is what was drawn: every traced piece is in the document's text calls.
      const drawn = doc.drawn.map((piece) => piece.text);
      trace.forEach((piece) => expect(drawn).toContain(piece.text));
      // Both carry a Summary heading.
      expect(drawn).toContain("SUMMARY");
      expect(element.shadowRoot.textContent).toContain("Summary");
    });

    it("sets certifications, the verify link, retired certifications and education on one left edge", () => {
      const model = buildViewModel(FULL, {
        includeHeader: false,
        includeSkills: false
      });
      model.certificationGroups = [
        {
          key: "group",
          issuer: "Salesforce",
          hasIssuer: true,
          lineText: "Alpha One (2025), Beta Two Longer (2024), Gamma (2023)",
          certifications: [
            { key: "a", text: "Alpha One (2025)" },
            { key: "b", text: "Beta Two Longer (2024)" },
            { key: "c", text: "Gamma (2023)" }
          ]
        }
      ];
      model.hasVerificationLink = true;
      model.verifyLabel = "Verify";
      model.verificationUrl = "https://example.test/verify";
      model.hasRetiredCertifications = true;
      model.retiredLabel = "Retired";
      model.retiredCertifications = [{ key: "r", text: "Old Cert (2019)" }];
      model.retiredLine = "Old Cert (2019)";
      model.education = [
        { key: "e", text: "Bachelor of Science, Example University, May 2015" }
      ];
      const doc = fakeDoc();
      writePdf(doc, model, { family: "Inter" });

      // Letter is 612 pt with 54 pt margins, so every left edge is 54.
      const leftOf = (text) => doc.drawn.find((entry) => entry.text === text).x;
      [
        "Bachelor of Science, Example University, May 2015",
        "Verify",
        "Salesforce:",
        "Retired:"
      ].forEach((text) => expect(leftOf(text)).toBeCloseTo(54));

      // One line per issuer, the label first and the names after it on the same row.
      const row = (text) => doc.drawn.find((entry) => entry.text === text);
      const names = row(
        "Alpha One (2025), Beta Two Longer (2024), Gamma (2023)"
      );
      expect(names.y).toBe(row("Salesforce:").y);
      expect(names.x).toBeGreaterThan(54);
      expect(row("Old Cert (2019)").y).toBe(row("Retired:").y);
      expect(row("Retired:").y).toBeGreaterThan(names.y);
    });

    it("draws the header centred, the title and dates of a role on one row", () => {
      const model = buildViewModel(FULL, {
        includeHeader: true,
        includeSkills: true
      });
      const doc = fakeDoc();
      writePdf(doc, model, { family: "Inter" });
      const name = doc.drawn.find((piece) => piece.text === "Ryan Bumstead");
      const nameWidth = "Ryan Bumstead".length * name.size * 0.5;
      expect(name.x + nameWidth / 2).toBeCloseTo(306, 5);
      const heading = doc.drawn.find(
        (piece) => piece.text === "Technical Architect"
      );
      const employer = doc.drawn.find((piece) => piece.text === "Acme");
      const dates = doc.drawn.find(
        (piece) => piece.text === "Apr 2023 - Present | Remote"
      );
      expect(dates.y).toBe(heading.y);
      expect(dates.x).toBeGreaterThan(heading.x);
      // The employer sits alone on the next line, at the left margin.
      expect(employer.y).toBeGreaterThan(heading.y);
      expect(employer.x).toBe(heading.x);
      expect(heading.style).toBe("bold");
      expect(dates.style).toBe("normal");
      // One rule under each section title, Summary included.
      expect(doc.line).toHaveBeenCalledTimes(5);
    });

    it("draws the summary under a Summary title styled like every other section title", () => {
      const model = buildViewModel(FULL, {
        includeHeader: true,
        includeSkills: true
      });
      const trace = [];
      const doc = fakeDoc();
      writePdf(doc, model, { family: "Inter", trace });
      const summaryTitle = doc.drawn.find((piece) => piece.text === "SUMMARY");
      const experienceTitle = doc.drawn.find(
        (piece) => piece.text === "EXPERIENCE"
      );
      const objective = doc.drawn.find((piece) => piece.text === FULL.summary);
      expect(summaryTitle.size).toBe(experienceTitle.size);
      expect(summaryTitle.style).toBe(experienceTitle.style);
      expect(summaryTitle.x).toBe(experienceTitle.x);
      expect(summaryTitle.size).toBe(RESUME_LAYOUT.type.sectionTitle.size);
      expect(objective.size).toBe(RESUME_LAYOUT.type.summary.size);
      expect(objective.style).toBe("normal");
      // Name, title and links, then the Summary title, the objective, then Experience.
      const order = trace.map((piece) => piece.text);
      const at = (text) => order.indexOf(text);
      expect(at("Ryan Bumstead")).toBeLessThan(at("SUMMARY"));
      expect(at("SUMMARY")).toBe(at(FULL.summary) - 1);
      expect(at(FULL.summary)).toBeLessThan(at("EXPERIENCE"));
      expect(objective.y).toBeGreaterThan(summaryTitle.y);
      expect(experienceTitle.y).toBeGreaterThan(objective.y);
      // The PDF reads in the same order as the ATS text.
      const ats = buildLines(model)
        .filter((line) => line.kind === "heading")
        .map((line) => line.text.toUpperCase());
      expect(
        trace
          .filter((piece) => piece.kind === "section")
          .map((piece) => piece.text)
      ).toEqual(ats);
    });

    it("draws no Summary title when there is no career objective", () => {
      const model = buildViewModel(
        { ...FULL, summary: null },
        { includeHeader: true, includeSkills: true }
      );
      const doc = fakeDoc();
      writePdf(doc, model, { family: "Inter" });
      const drawn = doc.drawn.map((piece) => piece.text);
      expect(drawn).not.toContain("SUMMARY");
      expect(drawn).toContain("Ryan Bumstead");
      expect(doc.line).toHaveBeenCalledTimes(4);
    });

    it("keeps a role's title, dates, employer and first bullet together, lets the rest flow and repeats the section title", () => {
      const longRoles = Array.from({ length: 14 }, (unused, index) => ({
        id: `a0100000000010${index}AAA`,
        title: `Role ${index + 1}`,
        employer: "Acme",
        startDate: "2020-01-01",
        endDate: "2021-01-01",
        isCurrent: index === 0,
        isRemote: false,
        highlights: [
          "A highlight long enough to wrap across more than one line of the page in the writer.",
          "A second highlight.",
          "A third highlight."
        ]
      }));
      const model = buildViewModel(
        { ...FULL, roles: longRoles },
        { includeHeader: true, includeSkills: true }
      );
      const trace = [];
      const doc = fakeDoc();
      writePdf(doc, model, { family: "Inter", trace });
      expect(doc.addPage).toHaveBeenCalled();

      const pagesByRole = {};
      let currentRole = null;
      trace.forEach((piece) => {
        if (piece.kind === "role") currentRole = piece.text;
        if (!["role", "dates", "marker", "bullet"].includes(piece.kind)) {
          currentRole = null;
        }
        if (currentRole) {
          pagesByRole[currentRole] = pagesByRole[currentRole] || new Set();
          pagesByRole[currentRole].add(piece.page);
        }
      });
      // The title row, dates, employer and first bullet always share a page.
      const roleStarts = trace.filter((piece) => piece.kind === "role");
      roleStarts.forEach((start) => {
        const at = trace.indexOf(start);
        const head = trace.slice(at, at + 5);
        expect(new Set(head.map((piece) => piece.page)).size).toBe(1);
      });
      // A section that carries over opens the next page with its title and "(continued)".
      const continued = trace.filter(
        (piece) => piece.kind === "section-continued"
      );
      expect(continued.length).toBeGreaterThan(0);
      continued.forEach((piece) => {
        expect(piece.text).toBe("EXPERIENCE (continued)");
        expect(piece.y).toBeLessThan(80);
      });
      expect(Object.keys(pagesByRole).length).toBeGreaterThan(0);
      // A section title is never the last thing on a page.
      trace
        .filter((piece) => piece.kind === "section")
        .forEach((title) => {
          const index = trace.indexOf(title);
          expect(trace[index + 1].page).toBe(title.page);
        });
      // Every piece sits inside the page margins.
      trace.forEach((piece) => {
        expect(piece.y).toBeGreaterThan(RESUME_LAYOUT.page.margin);
        expect(piece.y).toBeLessThan(792 - RESUME_LAYOUT.page.margin);
      });
    });

    it("builds the preview's custom properties from the spec at 1.6 px per point", () => {
      const style = previewStyle(RESUME_LAYOUT);
      Object.keys(RESUME_LAYOUT.type).forEach((key) => {
        const name = key.replace(
          /[A-Z]/g,
          (letter) => `-${letter.toLowerCase()}`
        );
        const px =
          Math.round(RESUME_LAYOUT.type[key].size * PREVIEW_PX_PER_PT * 100) /
          100;
        expect(style).toContain(`--resume-${name}-size: ${px}px`);
      });
      expect(style).toContain("--resume-section-title-size: 14.4px");
      expect(style).toContain("--resume-text-size: 16px");
    });
  });

  it("links the text version for the chosen focus next to the PDF button", async () => {
    const element = createComponent();
    getResume.emit(RESUME);
    await flushPromises();
    const link = query(element, "a.text-version");
    expect(link).not.toBeNull();
    expect(link.textContent.trim()).toBe("Text version");
    expect(link.getAttribute("href")).toBe("/resume/text/architect");
    expect(link.getAttribute("aria-label")).toBe(
      "Text version of the resume for Platform Architect"
    );
    expect(link.getAttribute("tabindex")).toBeNull();
    expect(link.parentElement.querySelector(".download-pdf")).not.toBeNull();

    const picker = query(element, "select.persona-picker");
    picker.value = "Consultant";
    picker.dispatchEvent(new CustomEvent("change"));
    await flushPromises();
    expect(query(element, "a.text-version").getAttribute("href")).toBe(
      "/resume/text/consultant"
    );
    expect(query(element, "a.text-version").getAttribute("aria-label")).toBe(
      "Text version of the resume for Solution Consultant"
    );
  });

  it("keeps the links in the preview at least 24 px tall and the toggles at 24 px or more", () => {
    const css = require("fs").readFileSync(
      require("path").join(__dirname, "..", "resumeBuilder.css"),
      "utf8"
    );
    const links = css.match(
      /\.preview-paper \.resume-link a,\s*\.preview-paper \.verify-link \{[^}]*\}/
    )[0];
    expect(links).toContain("display: inline-block");
    expect(links).toContain("min-height: 24px");
    expect(css.match(/\.toggle-input \{[^}]*\}/)[0]).toContain("width: 24px");
    expect(css.match(/\.toggle \{[^}]*\}/)[0]).toContain(
      "min-height: var(--pf-control-height, 44px)"
    );
  });

  it("places View source and the live data marker in the settings rail", () => {
    const element = createComponent();
    const row = query(element, ".rail-tools");
    expect(row).not.toBeNull();
    expect(row.querySelector("c-view-source").sourceKey).toBe("resumeBuilder");
    const marker = row.querySelector("c-data-source");
    expect(marker).not.toBeNull();
    expect(marker.sourceKeys).toContain("ResumeController_Roles");
    expect(marker.sourceKeys).toContain("ResumeController_Education");
    expect(query(element, ".card-actions")).toBeNull();
  });

  it("puts the rail tools after the export buttons and inside the settings panel", () => {
    const element = createComponent();
    const panel = query(element, ".config-panel");
    expect(panel.querySelector(".rail-tools")).not.toBeNull();
    expect(panel.querySelector(".actions")).not.toBeNull();
    const kids = [...panel.children].map((node) => node.className);
    expect(kids.indexOf("rail-tools")).toBeGreaterThan(
      kids.findIndex((name) => name.includes("actions"))
    );
  });

  it("keeps the Text version link and both toggles beside the rail tools", () => {
    const element = createComponent();
    expect(query(element, ".text-version")).not.toBeNull();
    expect(element.shadowRoot.querySelectorAll(".toggle-input")).toHaveLength(
      2
    );
  });

  it("does not move the rail tools with the screen width", () => {
    const original = window.matchMedia;
    window.matchMedia = jest.fn((media) => ({
      matches: media === "(max-width: 1023px)",
      addEventListener: jest.fn(),
      removeEventListener: jest.fn()
    }));
    try {
      const element = createComponent();
      expect(
        element.shadowRoot.querySelectorAll(".rail-tools c-view-source")
      ).toHaveLength(1);
    } finally {
      window.matchMedia = original;
    }
  });
});

describe("PDF title, file name and summary source", () => {
  const MODEL = buildViewModel(
    {
      summary: "The consultant summary.",
      header: {
        name: "Ryan Bumstead",
        title: "Architect",
        careerObjective: "Old."
      },
      roles: []
    },
    { includeHeader: true, includeSkills: false }
  );

  it("reads the summary from the response and ignores the header objective", () => {
    expect(MODEL.header.careerObjective).toBe("The consultant summary.");
    const none = buildViewModel(
      {
        summary: null,
        header: { name: "R", careerObjective: "Old." },
        roles: []
      },
      { includeHeader: true, includeSkills: false }
    );
    expect(none.header.careerObjective).toBe("");
    expect(buildLines(none).map((line) => line.text)).not.toContain("SUMMARY");
  });

  it("builds the title from the name and the focus label", () => {
    expect(pdfTitle(MODEL, "Salesforce Engineer")).toBe(
      "Ryan Bumstead resume, Salesforce Engineer"
    );
    expect(pdfTitle(MODEL, "")).toBe("Ryan Bumstead resume");
    expect(pdfTitle(null, "Platform Architect")).toBe(
      "Resume, Platform Architect"
    );
  });

  it("suffixes the file name with the persona value", () => {
    expect(pdfFileName(MODEL, "Engineer")).toBe(
      "Ryan_Bumstead_Resume_Engineer.pdf"
    );
    expect(pdfFileName(MODEL, "Consultant")).toBe(
      "Ryan_Bumstead_Resume_Consultant.pdf"
    );
  });

  it("writes the title and the language to the document", () => {
    const doc = fakeDoc();
    writePdf(doc, MODEL, { family: "Inter", title: "T" });
    expect(doc.setProperties).toHaveBeenCalledWith({ title: "T" });
    expect(doc.setLanguage).toHaveBeenCalledWith("en");
  });

  it("draws one employer heading over several roles, then each role as title with dates", () => {
    const model = buildViewModel(
      {
        roles: [
          {
            id: "a",
            title: "CRM Developer",
            employer: "Creighton",
            startDate: "2025-08-01",
            endDate: "2026-04-01",
            highlights: ["One."]
          },
          {
            id: "b",
            title: "Application Administrator",
            employer: "Creighton",
            startDate: "2021-06-01",
            endDate: "2025-08-01",
            highlights: ["Two."]
          }
        ]
      },
      { includeHeader: false, includeSkills: false }
    );
    expect(model.employers[0].isStacked).toBe(true);
    const doc = fakeDoc();
    const trace = [];
    writePdf(doc, model, { family: "Inter", trace });
    const experience = trace
      .filter((piece) => ["role", "dates", "employer"].includes(piece.kind))
      .map((piece) => `${piece.kind}:${piece.text}`);
    expect(experience).toEqual([
      "employer:Creighton",
      "role:CRM Developer",
      "dates:Aug 2025 - Apr 2026",
      "role:Application Administrator",
      "dates:Jun 2021 - Aug 2025"
    ]);
  });

  it("keeps an employer line on a role whose label differs from the heading", () => {
    const model = buildViewModel(
      {
        roles: [
          {
            id: "a",
            title: "Lead",
            employer: "Acme",
            startDate: "2023-01-01",
            highlights: ["One."]
          },
          {
            id: "b",
            title: "Advisor",
            employer: "Acme",
            isPartTime: true,
            isCurrent: true,
            startDate: "2022-01-01",
            highlights: ["Two."]
          }
        ]
      },
      { includeHeader: false, includeSkills: false }
    );
    const [group] = model.employers;
    expect(group.headingText).toBe("Acme");
    expect(group.roles.map((entry) => entry.showEmployer)).toEqual([
      false,
      true
    ]);
    expect(group.roles[1].employerText).toBe("Acme (part time)");
  });

  it("leaves the employer line out for a role with no employer", () => {
    const model = buildViewModel(
      {
        roles: [
          {
            id: "c",
            title: "Freelancer",
            employer: "",
            startDate: "2020-01-01",
            endDate: "2021-01-01",
            highlights: ["One."]
          }
        ]
      },
      { includeHeader: false, includeSkills: false }
    );
    const trace = [];
    writePdf(fakeDoc(), model, { family: "Inter", trace });
    expect(trace.some((piece) => piece.kind === "employer")).toBe(false);
  });
});

describe("grouping by employer and issuer", () => {
  const OPTIONS = { includeHeader: false, includeSkills: false };
  const role = (id, title, employer, start, end, extra = {}) => ({
    id,
    title,
    employer,
    startDate: start,
    endDate: end,
    isCurrent: false,
    isRemote: false,
    highlights: [`${title} highlight.`],
    ...extra
  });
  const build = (roles, certifications = []) =>
    buildViewModel({ roles, certifications }, OPTIONS);

  it("stacks two consecutive roles at one employer under one span, newest first", () => {
    const model = build([
      role(
        "a1",
        "Application Administrator",
        "Creighton",
        "2021-06-01",
        "2025-08-01"
      ),
      role("a2", "CRM Developer", "Creighton", "2025-08-01", "2026-04-01")
    ]);
    expect(model.employers).toHaveLength(1);
    const [group] = model.employers;
    expect(group.employer).toBe("Creighton");
    expect(group.isStacked).toBe(true);
    expect(group.spanText).toBe("Jun 2021 - Apr 2026");
    expect(group.roles.map((entry) => entry.title)).toEqual([
      "CRM Developer",
      "Application Administrator"
    ]);
    expect(group.roles[0].datesText).toBe("Aug 2025 - Apr 2026");
  });

  it("orders two roles held at once by start date and spans all of them", () => {
    const model = build([
      role("b1", "CAET Specialist", "MCC", "2017-07-01", "2021-06-01"),
      role("b2", "Instructor", "MCC", "2017-12-01", "2021-06-01"),
      role("b3", "Project Assistant", "MCC", "2017-01-01", "2018-07-01")
    ]);
    const [group] = model.employers;
    expect(group.roles.map((entry) => entry.title)).toEqual([
      "Instructor",
      "CAET Specialist",
      "Project Assistant"
    ]);
    expect(group.spanText).toBe("Jan 2017 - Jun 2021");
  });

  it("puts a part time role under the full time role that started months earlier, on the page, in the PDF and in the ATS text", () => {
    // Two roles held now, since a past part time role folds. The part time one starts five
    // months after the full time one.
    const partTime = role(
      "e1",
      "Non-Credit Instructor",
      "MCC",
      "2017-12-01",
      null,
      { isPartTime: true, isCurrent: true }
    );
    const fullTime = role(
      "e2",
      "CAET Services Specialist II",
      "MCC",
      "2017-07-03",
      null,
      { isPartTime: false, isCurrent: true }
    );
    // The server sends the later start first, which is what put the part time role on top.
    const model = build([partTime, fullTime]);
    const titles = ["CAET Services Specialist II", "Non-Credit Instructor"];

    expect(model.employers[0].roles.map((entry) => entry.title)).toEqual(
      titles
    );

    const doc = fakeDoc();
    writePdf(doc, model, { family: "Inter" });
    const drawn = doc.drawn.map((piece) => piece.text).join(" ");
    expect(drawn.indexOf(titles[0])).toBeGreaterThan(-1);
    expect(drawn.indexOf(titles[0])).toBeLessThan(drawn.indexOf(titles[1]));

    const text = toAtsText(buildLines(model));
    expect(text.indexOf(titles[0])).toBeLessThan(text.indexOf(titles[1]));
  });

  it("orders unrelated employers by end year first, and a missing flag counts as full time", () => {
    const model = build([
      role("f1", "Older", "A", "2017-01-01", "2018-01-01"),
      role("f2", "Newer", "B", "2019-01-01", "2020-01-01", {
        isPartTime: undefined
      })
    ]);
    expect(model.employers.map((group) => group.employer)).toEqual(["B", "A"]);
    expect(model.roles[0].isPartTime).toBe(false);
  });

  it("writes Present on the employer span when any role is current", () => {
    const model = build([
      role("c1", "Consultant", "TELUS", "2026-01-01", null, {
        isCurrent: true
      }),
      role("c2", "Analyst", "TELUS", "2022-01-01", "2025-12-01")
    ]);
    expect(model.employers[0].spanText).toBe("Jan 2022 - Present");
  });

  it("keeps a single role employer as one Title, Employer block", () => {
    const model = build([
      role("d1", "Architect", "Solo", "2021-10-01", "2022-10-01")
    ]);
    const [group] = model.employers;
    expect(group.isStacked).toBe(false);
    expect(group.roles[0].heading).toBe("Architect, Solo");
  });

  it("adds part time after the employer from the flag, on the page, in the PDF and in the ATS text, and never twice", () => {
    const model = build([
      role("p1", "Application Architect", "Freelance", "2021-10-01", null, {
        isCurrent: true,
        isPartTime: true
      }),
      role("p2", "Coach", "Delta Club (Part Time)", "2019-01-01", null, {
        isCurrent: true,
        isPartTime: true
      }),
      role("p3", "Lead", "Alpha Works", "2018-01-01", "2020-01-01")
    ]);
    const [freelance, delta, alpha] = model.employers;
    expect(freelance.employer).toBe("Freelance");
    expect(freelance.roles[0].heading).toBe(
      "Application Architect, Freelance (part time)"
    );
    expect(delta.roles[0].heading).toBe("Coach, Delta Club (Part Time)");
    expect(alpha.roles[0].heading).toBe("Lead, Alpha Works");

    const doc = fakeDoc();
    writePdf(doc, model, { family: "Inter" });
    const drawn = doc.drawn.map((piece) => piece.text).join(" ");
    expect(drawn).toContain("Application Architect");
    expect(drawn).toContain("Freelance (part time)");
    expect(drawn).not.toContain("(Part Time) (part time)");

    const text = toAtsText(buildLines(model));
    expect(text).toMatch(
      /Application Architect \| [^\n]+\nFreelance \(part time\)\n/
    );
    expect(text).toMatch(/Coach \| [^\n]+\nDelta Club \(Part Time\)\n/);
    expect(text).not.toMatch(/part time\) \(part time/i);
  });

  it("keeps highlights under their own title and never merges them", () => {
    const model = build([
      role("e1", "Admin", "Acme", "2020-01-01", "2021-01-01", {
        highlights: ["Admin one.", "Admin two."]
      }),
      role("e2", "Developer", "Acme", "2021-01-01", "2022-01-01", {
        highlights: ["Developer one."]
      })
    ]);
    const roles = model.employers[0].roles;
    expect(roles[0].title).toBe("Developer");
    expect(roles[0].highlights.map((entry) => entry.text)).toEqual([
      "Developer one."
    ]);
    expect(roles[1].highlights.map((entry) => entry.text)).toEqual([
      "Admin one.",
      "Admin two."
    ]);
  });

  it("leaves the Earlier roles line as it was", () => {
    const model = build([
      role("f1", "Developer", "Acme", "2021-01-01", "2022-01-01"),
      role("f2", "Technician", "Fiserv", "2016-01-01", "2016-10-03", {
        highlights: []
      })
    ]);
    expect(model.earlierRoles.text).toBe("Technician, Fiserv (2016)");
    expect(model.employers).toHaveLength(1);
  });

  it("keeps two roles at one employer together, even when one has no highlights", () => {
    const model = build([
      role("k1", "CRM Developer", "Creighton", "2025-08-01", "2026-04-10"),
      role(
        "k2",
        "Application Administrator",
        "Creighton",
        "2021-06-14",
        "2025-08-01",
        {
          highlights: []
        }
      )
    ]);
    expect(model.earlierRoles).toBeNull();
    expect(model.employers).toHaveLength(1);
    const [group] = model.employers;
    expect(group.isStacked).toBe(true);
    expect(group.roles.map((entry) => entry.title)).toEqual([
      "CRM Developer",
      "Application Administrator"
    ]);
    expect(group.spanText).toBe("Jun 2021 - Apr 2026");
    expect(model.roleCount).toBe(2);
  });

  it("folds every role that ended before 2018 and every past part time role, and keeps the rest", () => {
    const model = build([
      role("k0", "Specialist", "MCC", "2017-07-03", "2021-06-18"),
      role("k1", "Instructor", "MCC", "2017-12-01", "2021-06-01", {
        isPartTime: true
      }),
      role("k2", "Consultant", "Freelance", "2021-10-01", null, {
        isCurrent: true,
        isPartTime: true
      }),
      role("k3", "Project Assistant", "MCC", "2017-01-02", "2017-07-02"),
      role("k4", "GIS Analyst", "Mapworks", "2015-03-02", "2015-08-31"),
      role("k5", "Technician", "Fiserv", "2016-01-01", "2016-10-03", {
        highlights: []
      })
    ]);
    // A part time role I still hold prints like any other.
    expect(model.roles.map((entry) => entry.title)).toEqual([
      "Consultant",
      "Specialist"
    ]);
    expect(model.earlierRoles.count).toBe(4);
    expect(model.earlierRoles.text).toBe(
      "Instructor, MCC (part time) (2017 to 2021) · Project Assistant, MCC (2017) · Technician, Fiserv (2016) · GIS Analyst, Mapworks (2015)"
    );
    expect(model.roleCount).toBe(2);
    expect(model.earlierRoleCount).toBe(4);
  });

  it("does not add a second part time tag when the title already says it", () => {
    const model = build([
      role(
        "p1",
        "Salesforce Application Architect (freelance, part time)",
        "Freelance",
        "2021-10-01",
        null,
        { isCurrent: true, isPartTime: true }
      )
    ]);
    const [entry] = model.roles;
    expect(entry.title).toBe(
      "Salesforce Application Architect (freelance, part time)"
    );
    expect(entry.employerText).toBe("Freelance");
    const text = toAtsText(buildLines(model));
    expect(text).toContain("\nFreelance\n");
    expect(text).not.toContain("part time)\nFreelance (part time)");
  });

  it("still folds a no highlight role whose employer has no other role", () => {
    const model = build([
      role("m1", "Developer", "Acme", "2021-01-01", "2022-01-01"),
      role("m2", "Technician", "Fiserv", "2016-01-01", "2016-10-03", {
        highlights: []
      })
    ]);
    expect(model.earlierRoles.text).toBe("Technician, Fiserv (2016)");
    expect(model.employers).toHaveLength(1);
  });

  it("writes a folded role into the Earlier roles line of the ATS text and never as a role", () => {
    const model = build([
      role("n1", "Instructor", "MCC", "2017-12-01", "2021-06-01"),
      role("n2", "Technician", "Fiserv", "2016-01-01", "2016-10-03"),
      role("n3", "GIS Analyst", "Mapworks", "2015-03-02", "2015-08-31")
    ]);
    const text = toAtsText(buildLines(model));
    expect(text).toContain(
      "Instructor | Dec 2017 - Jun 2021\nMCC\n- Instructor highlight.\n\nEarlier roles: Technician, Fiserv (2016) · GIS Analyst, Mapworks (2015)"
    );
    expect(text).not.toContain("Technician | ");
  });

  it("names an employer once over its roles, and keeps the employer line on a single role", async () => {
    const element = createElement("c-resume-builder", { is: ResumeBuilder });
    document.body.appendChild(element);
    getResume.emit({
      roles: [
        role("g1", "Admin", "Acme", "2020-01-01", "2021-01-01"),
        role("g2", "Developer", "Acme", "2021-01-01", "2022-01-01"),
        role("g3", "Solo Role", "Alone", "2019-01-01", "2019-12-01")
      ],
      certifications: []
    });
    await new Promise((resolve) => process.nextTick(resolve));
    const groups = Array.from(
      element.shadowRoot.querySelectorAll(".resume-employer")
    );
    expect(groups).toHaveLength(2);
    const headings = element.shadowRoot.querySelectorAll(".employer-heading");
    expect(headings).toHaveLength(1);
    expect(headings[0].textContent.trim()).toBe("Acme");
    expect(groups[0].contains(headings[0])).toBe(true);
    expect(
      Array.from(groups[0].querySelectorAll(".role-title")).map((node) =>
        node.textContent.trim()
      )
    ).toEqual(["Developer", "Admin"]);
    expect(groups[0].querySelectorAll(".role-employer")).toHaveLength(0);
    expect(groups[1].querySelector(".role-heading").textContent.trim()).toBe(
      "Solo Role"
    );
    expect(groups[1].querySelector(".role-employer").textContent.trim()).toBe(
      "Alone"
    );
  });

  it("lists certifications flat, newest first, as short name and year under the issuer", () => {
    const model = build(
      [],
      [
        {
          name: "Salesforce Certified Platform App Builder",
          issuer: "Salesforce",
          dateValue: "2024-03-01"
        },
        {
          name: "Salesforce Certified Data 360 Consultant",
          issuer: "Salesforce",
          dateValue: "2025-03-17"
        }
      ]
    );
    expect(model.certificationGroups).toHaveLength(1);
    expect(model.certificationGroups[0].issuer).toBe("Salesforce");
    expect(
      model.certificationGroups[0].certifications.map((cert) => cert.text)
    ).toEqual(["Data 360 Consultant (2025)", "Platform App Builder (2024)"]);
  });

  it("gives a second issuer its own label and keeps an unprefixed name whole", () => {
    const model = build(
      [],
      [
        {
          name: "Salesforce Certified Data 360 Consultant",
          issuer: "Salesforce",
          dateValue: "2025-03-17"
        },
        {
          name: "Certified Kubernetes Administrator",
          issuer: "CNCF",
          dateValue: "2025-01-10"
        }
      ]
    );
    expect(model.certificationGroups.map((group) => group.issuer)).toEqual([
      "Salesforce",
      "CNCF"
    ]);
    expect(model.certificationGroups[1].certifications[0].text).toBe(
      "Certified Kubernetes Administrator (2025)"
    );
    expect(shortCertName("Salesforce Certified X", "Salesforce")).toBe("X");
    expect(shortCertName("Other Name", "Salesforce")).toBe("Other Name");
  });

  it("writes two ATS lines per role, the employer repeated and full certification names", () => {
    const model = build(
      [
        role(
          "h1",
          "Application Administrator",
          "Creighton University",
          "2021-06-01",
          "2025-08-01"
        ),
        role(
          "h2",
          "CRM Developer",
          "Creighton University",
          "2025-08-01",
          "2026-04-01"
        )
      ],
      [
        {
          name: "Salesforce Certified Platform App Builder",
          issuer: "Salesforce",
          dateValue: "2024-03-01"
        }
      ]
    );
    const text = toAtsText(buildLines(model));
    expect(text).toContain(
      "CRM Developer | Aug 2025 - Apr 2026\nCreighton University\n- CRM Developer highlight."
    );
    expect(text).toContain(
      "Application Administrator | Jun 2021 - Aug 2025\nCreighton University\n- Application Administrator highlight."
    );
    expect(text).toContain(
      "Salesforce Certified Platform App Builder, Salesforce, Mar 2024"
    );
  });
});

describe("c-resume-builder paper fade", () => {
  const originalMatchMedia = window.matchMedia;

  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    window.matchMedia = originalMatchMedia;
    jest.clearAllMocks();
  });

  async function changeFocus(element, persona) {
    const picker = query(element, "select.persona-picker");
    picker.value = persona;
    picker.dispatchEvent(new CustomEvent("change"));
    await flushPromises();
    getResume.emit({ ...RESUME, persona });
    await flushPromises();
  }

  it("fades the paper back in on each focus change, never on the first load", async () => {
    window.matchMedia = jest.fn(() => ({ matches: false }));
    const element = createComponent();
    getResume.emit(RESUME);
    await flushPromises();
    expect(query(element, ".preview-paper").className).toBe("preview-paper");
    await changeFocus(element, "Engineer");
    expect(query(element, ".preview-paper").className).toBe(
      "preview-paper paper-fade-a"
    );
    await changeFocus(element, "Consultant");
    expect(query(element, ".preview-paper").className).toBe(
      "preview-paper paper-fade-b"
    );
  });

  it("does not fade when the system asks for reduced motion", async () => {
    window.matchMedia = jest.fn(() => ({ matches: true }));
    const element = createComponent();
    getResume.emit(RESUME);
    await flushPromises();
    await changeFocus(element, "Engineer");
    expect(query(element, ".preview-paper").className).toBe("preview-paper");
  });
});
