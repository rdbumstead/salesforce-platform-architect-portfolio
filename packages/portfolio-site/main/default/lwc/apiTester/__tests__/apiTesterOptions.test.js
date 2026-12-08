/**
 * @description       : Unit tests for the API Lab filter options and the phone layout: the
 *                      option lists from ApiLabOptionsController as picklists with "Any" first,
 *                      a picked name sending its Id, the text box kept when the org returns no
 *                      options, the hint on its own line, and below the phone breakpoint the
 *                      filters, Advanced, the response details and the token form as closed
 *                      button disclosures that send api_lab_section_toggled. The catalog is the
 *                      real generated API_Lab_Catalog resource.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @Created           : 10/24/2026
 **/
import { readFileSync } from "fs";
import { join } from "path";
import { createElement } from "@lwc/engine-dom";
import ApiTester, {
  OPTIONS_ERROR,
  controlKind,
  ID_OPTION_HINT,
  KIND_ID,
  KIND_OPTIONS,
  KIND_PILLS,
  KIND_TEXT,
  PHONE_QUERY
} from "c/apiTester";
import getCatalog from "@salesforce/apex/ApiLabController.getCatalog";
import getOptions from "@salesforce/apex/ApiLabOptionsController.getOptions";
import invoke from "@salesforce/apex/ApiLabController.invokeVersioned";
import { trackEvent } from "c/analyticsService";

jest.mock(
  "c/analyticsService",
  () => ({
    trackEvent: jest.fn(),
    EVENTS: {
      API_TEST_EXECUTED: "api_test_executed",
      API_LAB_SECTION_TOGGLED: "api_lab_section_toggled"
    }
  }),
  { virtual: true }
);
jest.mock(
  "@salesforce/apex/ApiLabController.getCatalog",
  () => {
    const { createApexTestWireAdapter } = require("@salesforce/sfdx-lwc-jest");
    return { default: createApexTestWireAdapter(jest.fn()) };
  },
  { virtual: true }
);
jest.mock(
  "@salesforce/apex/ApiLabOptionsController.getOptions",
  () => {
    const { createApexTestWireAdapter } = require("@salesforce/sfdx-lwc-jest");
    return { default: createApexTestWireAdapter(jest.fn()) };
  },
  { virtual: true }
);
jest.mock(
  "@salesforce/apex/ApiLabController.invokeVersioned",
  () => ({ default: jest.fn() }),
  { virtual: true }
);
jest.mock(
  "@salesforce/apex/ApiLabController.requestEvaluatorToken",
  () => ({ default: jest.fn() }),
  { virtual: true }
);

const CATALOG_TEXT = readFileSync(
  join(
    process.cwd(),
    "packages/portfolio-site/main/default/staticresources/API_Lab_Catalog.json"
  ),
  "utf8"
);

const PROJECT_ID = "a0Xdh000001AbCdEAF";

const OPTIONS = {
  projectKey: [
    { label: "Platform Architect Portfolio", value: PROJECT_ID },
    { label: "Literacy Pilot", value: "a0Xdh000002AbCdEAF" }
  ],
  projectId: [
    { label: "Platform Architect Portfolio", value: PROJECT_ID },
    { label: "Literacy Pilot", value: "a0Xdh000002AbCdEAF" }
  ],
  issuerName: [
    { label: "Salesforce", value: "Salesforce" },
    { label: "State College", value: "State College" }
  ],
  persona: [
    { label: "Architect", value: "Architect" },
    { label: "Consultant", value: "Consultant" },
    { label: "Engineer", value: "Engineer" }
  ],
  contactName: []
};

/** Picks a path in the endpoint combobox as a visitor does: open the list, click the option. */
async function chooseEndpoint(input, path) {
  const root = input.getRootNode();
  const tick = () => new Promise((resolve) => process.nextTick(resolve));
  input.dispatchEvent(new CustomEvent("click"));
  await tick();
  root
    .querySelector(`[role="option"][data-path="${path}"]`)
    .dispatchEvent(new CustomEvent("click"));
  await tick();
}

const flush = () => new Promise((resolve) => process.nextTick(resolve));

const $ = (element, selector) => element.shadowRoot.querySelector(selector);
const $$ = (element, selector) =>
  Array.from(element.shadowRoot.querySelectorAll(selector));

/** A matchMedia stand in whose answer a test can change later. */
function mockMatchMedia(matches) {
  const listeners = [];
  const query = {
    matches,
    media: PHONE_QUERY,
    addEventListener: jest.fn((type, listener) => listeners.push(listener)),
    removeEventListener: jest.fn()
  };
  window.matchMedia = jest.fn(() => query);
  return {
    query,
    change(next) {
      query.matches = next;
      listeners.forEach((listener) => listener({ matches: next }));
    }
  };
}

function create(options = OPTIONS) {
  const element = createElement("c-api-tester", { is: ApiTester });
  document.body.appendChild(element);
  getCatalog.emit(CATALOG_TEXT);
  if (options) {
    getOptions.emit(options);
  }
  return element;
}

async function choosePath(element, path) {
  await chooseEndpoint($(element, "input.endpoint-picker"), path);
  await flush();
}

function pick(element, name, value) {
  const select = $(element, `select[data-name="${name}"]`);
  select.value = value;
  select.dispatchEvent(new CustomEvent("change"));
}

function disclosure(element, section) {
  return $(element, `button.disclosure[data-section="${section}"]`);
}

describe("c-api-tester filter options", () => {
  const originalMatchMedia = window.matchMedia;

  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    window.matchMedia = originalMatchMedia;
    jest.clearAllMocks();
  });

  it("shows an Id filter as a picklist of names with Any first and sends the Id", async () => {
    invoke.mockResolvedValue({
      statusCode: 200,
      latencyMs: 10,
      headers: {},
      body: "[]"
    });
    const element = create();
    await flush();
    await choosePath(element, "/sapi/project-assets");

    const select = $(element, 'select[data-name="projectKey"]');
    expect(select).not.toBeNull();
    expect($(element, 'input[data-name="projectKey"]')).toBeNull();
    const options = Array.from(select.querySelectorAll("option"));
    expect(options.map((option) => option.textContent.trim())).toEqual([
      "Any",
      "Platform Architect Portfolio",
      "Literacy Pilot"
    ]);
    expect(options[0].value).toBe("");

    pick(element, "projectKey", PROJECT_ID);
    await flush();
    expect($(element, "code.query-string").textContent).toBe(
      `?projectKey=${PROJECT_ID}`
    );
    expect($(element, "button.disclosure")).not.toBeNull();

    $(element, "button.execute-button").click();
    await flush();
    expect(invoke).toHaveBeenCalledWith({
      path: "/sapi/project-assets",
      params: { projectKey: PROJECT_ID },
      apiVersion: "v2"
    });
  });

  describe.each([
    ["projectId", "projectKey", "/sapi/project-assets", "prj_a1b2c3d4e5"],
    [
      "experienceId",
      "experienceKey",
      "/sapi/experience-highlights",
      "exp_a1b2c3d4e5"
    ],
    [
      "certificationId",
      "certificationKey",
      "/sapi/certification-skills",
      "crt_a1b2c3d4e5"
    ]
  ])("the %s filter", (idName, keyName, path, key) => {
    const LISTS = {
      [idName]: [{ label: "Record one", value: "a0Xdh000009IdOnlyAA" }],
      [keyName]: [{ label: "Record one", value: key }]
    };

    async function run(version) {
      invoke.mockResolvedValue({
        statusCode: 200,
        latencyMs: 10,
        headers: {},
        body: "[]"
      });
      const element = create(LISTS);
      await flush();
      await choosePath(element, path);
      if (version === "v1") {
        const versionSelect = $(element, "select.version-picker");
        versionSelect.value = "v1";
        versionSelect.dispatchEvent(new CustomEvent("change"));
        await flush();
      }
      return element;
    }

    it("is a picker filled from the key list under v2 and sends the key", async () => {
      const element = await run("v2");
      expect($(element, `select[data-name="${keyName}"]`)).not.toBeNull();
      expect($(element, `input[data-name="${keyName}"]`)).toBeNull();
      expect($(element, `[data-name="${idName}"]`)).toBeNull();
      pick(element, keyName, key);
      await flush();
      $(element, "button.execute-button").click();
      await flush();
      expect(invoke).toHaveBeenLastCalledWith({
        path,
        params: { [keyName]: key },
        apiVersion: "v2"
      });
    });

    it("is a picker filled from the Id list under v1 and sends the v1 name", async () => {
      const element = await run("v1");
      const select = $(element, `select[data-name="${idName}"]`);
      expect(select).not.toBeNull();
      expect($(element, `input[data-name="${idName}"]`)).toBeNull();
      expect($(element, `[data-name="${keyName}"]`)).toBeNull();
      expect(
        Array.from(select.querySelectorAll("option")).map(
          (option) => option.value
        )
      ).toEqual(["", "a0Xdh000009IdOnlyAA"]);
      pick(element, idName, "a0Xdh000009IdOnlyAA");
      await flush();
      $(element, "button.execute-button").click();
      await flush();
      expect(invoke).toHaveBeenLastCalledWith({
        path,
        params: { [idName]: "a0Xdh000009IdOnlyAA" },
        apiVersion: "v1"
      });
    });
  });

  it("puts the hint on its own line under the name", async () => {
    const element = create();
    await flush();
    await choosePath(element, "/sapi/project-assets");

    const label = $(element, 'select[data-name="projectKey"]').closest("label");
    expect(label.querySelector(".param-label").textContent).toBe("projectKey");
    const hint = label.querySelector(".param-hint");
    expect(hint.textContent).toBe(ID_OPTION_HINT);
    expect(hint.parentElement).toBe(label);
    expect(label.querySelector(".param-label .param-hint")).toBeNull();
  });

  it("shows a name filter as a picklist sending the name, with the spec's hint", async () => {
    const element = create();
    await flush();
    await choosePath(element, "/sapi/education");

    pick(element, "issuerName", "State College");
    await flush();
    expect($(element, "code.query-string").textContent).toBe(
      "?issuerName=State%20College"
    );
    const label = $(element, 'select[data-name="issuerName"]').closest("label");
    expect(label.querySelector(".param-hint").textContent).toBe(
      "Filter by Issuer Name."
    );
    expect(
      $(element, `select[data-name="issuerName"] option[value="State College"]`)
        .selected
    ).toBe(true);
  });

  it("keeps the text box when the org has no options for a parameter", async () => {
    const element = create();
    await flush();
    await choosePath(element, "/sapi/contacts");

    expect($(element, 'input[data-name="contactName"]').type).toBe("text");
    expect($(element, 'select[data-name="contactName"]')).toBeNull();
  });

  it("keeps every text box when the options cannot load", async () => {
    const element = create(null);
    getOptions.error({ body: { message: "nope" } });
    await flush();
    await choosePath(element, "/sapi/project-assets");

    expect($(element, 'input[data-name="projectKey"]').type).toBe("text");
    expect($(element, "p.catalog-error")).toBeNull();
    expect($(element, "p.options-notice").textContent.trim()).toBe(
      OPTIONS_ERROR
    );
  });

  it("shows no filter notice when the options load", async () => {
    const element = create();
    await flush();

    expect($(element, "p.options-notice")).toBeNull();
  });

  it("leaves a spec enum as it is even when the org has options for its name", async () => {
    const element = create();
    await flush();
    await choosePath(element, "/papi/resume/generate");

    expect($(element, 'fieldset[data-param="persona"]')).not.toBeNull();
    expect($(element, 'select[data-name="persona"]')).toBeNull();
  });

  it("picks the control kind from the options", () => {
    expect(controlKind({ name: "projectId", type: "string" }, OPTIONS)).toBe(
      KIND_OPTIONS
    );
    expect(controlKind({ name: "contactName", type: "string" }, OPTIONS)).toBe(
      KIND_TEXT
    );
    expect(controlKind({ name: "experienceId", type: "string" }, {})).toBe(
      KIND_ID
    );
    expect(controlKind({ name: "projectId", type: "string" })).toBe(KIND_ID);
    expect(
      controlKind(
        { name: "persona", type: "string", enum: ["Consultant", "Engineer"] },
        OPTIONS
      )
    ).toBe(KIND_PILLS);
  });
});

describe("c-api-tester phone sections", () => {
  const originalMatchMedia = window.matchMedia;

  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    window.matchMedia = originalMatchMedia;
    jest.clearAllMocks();
  });

  it("asks the site's phone breakpoint", () => {
    mockMatchMedia(false);
    create();
    expect(window.matchMedia).toHaveBeenCalledWith("(max-width: 767.98px)");
  });

  it("starts with the endpoint and Execute showing and every section closed", async () => {
    mockMatchMedia(true);
    const element = create();
    await flush();

    expect($(element, "input.endpoint-picker")).not.toBeNull();
    expect($(element, "button.execute-button")).not.toBeNull();
    ["filters", "advanced", "token", "tools"].forEach((section) => {
      const button = disclosure(element, section);
      expect(button.tagName).toBe("BUTTON");
      expect(button.getAttribute("aria-expanded")).toBe("false");
      const panel = $(
        element,
        `[id="${button.getAttribute("aria-controls")}"]`
      );
      expect(panel).not.toBeNull();
      expect(panel.hidden).toBe(true);
    });
    expect(disclosure(element, "filters").textContent.trim()).toBe(
      "Filters (0)"
    );
    expect(disclosure(element, "advanced").textContent.trim()).toBe("Advanced");
    expect(disclosure(element, "token").textContent.trim()).toBe(
      "Request an evaluator token"
    );
  });

  it("opens and closes a section, sending api_lab_section_toggled each time", async () => {
    mockMatchMedia(true);
    const element = create();
    await flush();

    const button = disclosure(element, "filters");
    button.click();
    await flush();
    expect(button.getAttribute("aria-expanded")).toBe("true");
    expect(
      $(element, `[id="${button.getAttribute("aria-controls")}"]`).hidden
    ).toBe(false);
    expect(trackEvent).toHaveBeenCalledTimes(1);
    expect(trackEvent).toHaveBeenLastCalledWith("api_lab_section_toggled", {
      section: "filters",
      expanded: true
    });

    button.click();
    await flush();
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(trackEvent).toHaveBeenCalledTimes(2);
    expect(trackEvent).toHaveBeenLastCalledWith("api_lab_section_toggled", {
      section: "filters",
      expanded: false
    });
  });

  it("counts the chosen values in the Filters heading", async () => {
    mockMatchMedia(true);
    const element = create();
    await flush();
    await choosePath(element, "/sapi/education");
    disclosure(element, "filters").click();
    await flush();

    pick(element, "issuerName", "Salesforce");
    await flush();
    expect(disclosure(element, "filters").textContent.trim()).toBe(
      "Filters (1)"
    );
    $(element, 'input[data-name="limit"]').value = "5";
    $(element, 'input[data-name="limit"]').dispatchEvent(
      new CustomEvent("change")
    );
    await flush();
    expect(disclosure(element, "filters").textContent.trim()).toBe(
      "Filters (2)"
    );
    expect($(element, "code.query-string").textContent).toBe(
      "?issuerName=Salesforce&limit=5"
    );
  });

  it("opens the response details on its own after a call, and the disclosure follows", async () => {
    mockMatchMedia(true);
    invoke.mockResolvedValue({
      statusCode: 200,
      latencyMs: 12,
      headers: { "X-Request-Id": "r-1" },
      body: "[]"
    });
    const element = create();
    await flush();
    $(element, "button.execute-button").click();
    await flush();
    await flush();

    expect($(element, ".status-value").textContent).toBe("200");
    const button = disclosure(element, "response");
    expect(button.textContent.trim()).toBe("Response details");
    expect(button.getAttribute("aria-expanded")).toBe("true");
    const panel = $(element, `[id="${button.getAttribute("aria-controls")}"]`);
    expect(panel.hidden).toBe(false);
    expect(panel.querySelector(".header-panel")).not.toBeNull();
    // Opened by code, so only the run is recorded and no toggle event is sent.
    expect(trackEvent).toHaveBeenCalledTimes(1);
    expect(trackEvent.mock.calls[0][0]).toBe("api_test_executed");
  });

  it("opens the details again on every run, even after a manual close", async () => {
    mockMatchMedia(true);
    invoke.mockResolvedValue({
      statusCode: 200,
      latencyMs: 12,
      headers: { "X-Request-Id": "r-1" },
      body: "[]"
    });
    const element = create();
    await flush();
    $(element, "button.execute-button").click();
    await flush();
    await flush();

    const button = disclosure(element, "response");
    button.click();
    await flush();
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(
      $(element, `[id="${button.getAttribute("aria-controls")}"]`).hidden
    ).toBe(true);
    // The press is recorded, because it is the visitor's own.
    expect(trackEvent).toHaveBeenLastCalledWith("api_lab_section_toggled", {
      section: "response",
      expanded: false
    });

    $(element, "button.execute-button").click();
    await flush();
    await flush();
    const again = disclosure(element, "response");
    expect(again.getAttribute("aria-expanded")).toBe("true");
    expect(
      $(element, `[id="${again.getAttribute("aria-controls")}"]`).hidden
    ).toBe(false);
    const toggles = trackEvent.mock.calls.filter(
      ([name]) => name === "api_lab_section_toggled"
    );
    expect(toggles).toHaveLength(1);
  });

  it("scrolls to the summary, not the details, and leaves the other sections as they were", async () => {
    mockMatchMedia(true);
    invoke.mockResolvedValue({
      statusCode: 200,
      latencyMs: 12,
      headers: {},
      body: "[]"
    });
    const scrolled = [];
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function scroll() {
      scrolled.push(this.className);
    };
    try {
      const element = create();
      await flush();
      $(element, "button.execute-button").click();
      await flush();
      await flush();

      expect(scrolled).toHaveLength(1);
      expect(scrolled[0]).toContain("result-summary");
      ["filters", "advanced", "token"].forEach((section) =>
        expect(disclosure(element, section).getAttribute("aria-expanded")).toBe(
          "false"
        )
      );
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });

  it("puts focus back on Execute when the run finishes, and never inside the answer", async () => {
    for (const phone of [true, false]) {
      mockMatchMedia(phone);
      invoke.mockResolvedValue({
        statusCode: 200,
        latencyMs: 12,
        headers: {},
        body: "[]"
      });
      const element = create();
      await flush();
      const execute = $(element, "button.execute-button");
      execute.focus();
      execute.click();
      // The button is disabled while the request runs, which drops focus.
      await flush();
      await flush();

      expect($(element, ".status-value").textContent).toBe("200");
      expect(execute.disabled).toBe(false);
      expect(element.shadowRoot.activeElement).toBe(execute);
      expect(
        $$(element, ".section-panel").some((panel) =>
          panel.contains(element.shadowRoot.activeElement)
        )
      ).toBe(false);
      while (document.body.firstChild) {
        document.body.removeChild(document.body.firstChild);
      }
    }
  });

  it("opens the details after a failed run too", async () => {
    mockMatchMedia(true);
    invoke.mockRejectedValue(new Error("down"));
    const element = create();
    await flush();
    $(element, "button.execute-button").click();
    await flush();
    await flush();

    expect($(element, ".invoke-error")).not.toBeNull();
    // A later good run then shows its details with no tap.
    invoke.mockResolvedValue({
      statusCode: 200,
      latencyMs: 5,
      headers: {},
      body: "[]"
    });
    $(element, "button.execute-button").click();
    await flush();
    await flush();
    expect(disclosure(element, "response").getAttribute("aria-expanded")).toBe(
      "true"
    );
  });

  it("shows the filters and Advanced open on desktop, and folds the token and tools at every width", async () => {
    mockMatchMedia(false);
    const element = create();
    await flush();

    expect(
      $$(element, "button.disclosure").map((b) => b.dataset.section)
    ).toEqual(["token", "tools"]);
    expect(
      $$(element, "button.disclosure").map((b) =>
        b.getAttribute("aria-expanded")
      )
    ).toEqual(["false", "false"]);
    const panel = (section) => $(element, `.${section}-section .section-panel`);
    expect(panel("token").hidden).toBe(true);
    expect(panel("tools").hidden).toBe(true);
    $$(element, ".param-section .section-panel").forEach((p) =>
      expect(p.hidden).toBe(false)
    );
    $(element, 'button[data-section="token"]').click();
    await flush();
    expect(panel("token").hidden).toBe(false);
    expect($(element, ".param-section h3").textContent.trim()).toBe(
      "Query parameters"
    );
  });

  it("follows the breakpoint when the width changes", async () => {
    const media = mockMatchMedia(false);
    const element = create();
    await flush();
    expect(disclosure(element, "filters")).toBeNull();
    expect(disclosure(element, "token")).not.toBeNull();

    media.change(true);
    await flush();
    expect(disclosure(element, "filters").getAttribute("aria-expanded")).toBe(
      "false"
    );

    media.change(false);
    await flush();
    expect(disclosure(element, "filters")).toBeNull();
  });

  it("stops listening when it leaves the page", () => {
    const media = mockMatchMedia(true);
    const element = create();
    document.body.removeChild(element);
    expect(media.query.removeEventListener).toHaveBeenCalledWith(
      "change",
      expect.any(Function)
    );
  });
});
