/**
 * @description       : Unit tests for the product section with one product, with a featured product
 *                      and a row, with nothing featured, with no products, and for a fresh, an old
 *                      and a missing read of the release facts.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @Created           : 12/17/2026
 **/
const GLASSOPS = {
  key: "glassops",
  name: "GlassOps",
  featured: true,
  kind: "Release pipeline",
  line: "Deploys under a record.",
  intro: "The only one.",
  page: "glassops",
  repo: "https://github.com/a/glassops"
};
const SAMPLE = {
  key: "sample",
  name: "Sample product",
  line: "A made up product.",
  page: "",
  repo: "https://github.com/a/sample"
};
const FACTS = {
  readAt: "2026-12-17T05:21:49Z",
  stale: false,
  products: {
    glassops: {
      tag: "v1.7.0",
      publishedAt: "2026-12-17T03:18:05Z",
      finalReleases: 10,
      status: "active",
      deployTag: "v1.6.0"
    },
    sample: {
      tag: "v0.1.0",
      publishedAt: "2026-01-01T00:00:00Z",
      finalReleases: 1,
      status: "quiet"
    }
  }
};

let loads = 0;

/** Loads the section with one list and one set of facts, as a build does. */
function load(list, facts) {
  jest.resetModules();
  jest.doMock("c/productList", () => ({ PRODUCT_LIST: list }));
  jest.doMock("c/productFacts", () => ({ readFacts: () => facts }));
  const trackEvent = jest.fn();
  jest.doMock("c/analyticsService", () => ({
    ...jest.requireActual("c/analyticsService"),
    trackEvent
  }));
  jest.doMock(
    "@salesforce/community/basePath",
    () => ({ __esModule: true, default: "/portfolio" }),
    { virtual: true }
  );
  jest.doMock(
    "@salesforce/apex/ProjectCardController.getHomeCaseStudies",
    () => {
      const {
        createApexTestWireAdapter
      } = require("@salesforce/sfdx-lwc-jest");
      return { default: createApexTestWireAdapter(jest.fn()) };
    },
    { virtual: true }
  );
  const { createElement } = require("@lwc/engine-dom");
  const section = require("c/productSection");
  const wire =
    require("@salesforce/apex/ProjectCardController.getHomeCaseStudies").default;
  const element = createElement(`c-product-section-${(loads += 1)}`, {
    is: section.default
  });
  document.body.appendChild(element);
  const all = (id) =>
    Array.from(element.shadowRoot.querySelectorAll(`[data-id="${id}"]`));
  const text = (id) => {
    const [first] = all(id);
    return first ? first.textContent.replace(/\s+/g, " ").trim() : null;
  };
  return { all, text, wire, trackEvent };
}

const flush = () => Promise.resolve();
const card = (headlineSource) => ({
  liveUrl: "https://ryanbumstead.com/glassops",
  headlineMetric: "57 production deploys",
  headlineLabel: "signed and verified",
  headlineSource
});

describe("c-product-section", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
  });

  it("tells one product as a single feature with its release record", () => {
    const { all, text } = load([GLASSOPS], FACTS);
    expect(text("products-heading")).toBe("The product I maintain");
    expect(text("products-intro")).toBe("The only one.");
    expect(all("product-feature")).toHaveLength(1);
    expect(all("product-rows")).toHaveLength(0);
    expect(
      all("product-facts")[0].textContent.replace(/\s+/g, " ").trim()
    ).toBe(
      "Latest releasev1.7.0ReleasedDec 17, 2026Final releases10This site deploys withv1.6.0"
    );
    expect(text("product-basis")).toBe("Read from GitHub on Dec 17, 2026.");
  });

  it("keeps the featured card and adds a row with name, line, status and links", () => {
    const { all, text } = load([SAMPLE, GLASSOPS], FACTS);
    expect(text("products-heading")).toBe("Products I maintain");
    expect(all("product-feature")[0].dataset.product).toBe("glassops");
    const rows = all("product-row");
    expect(rows.map((row) => row.dataset.product)).toEqual(["sample"]);
    expect(rows[0].querySelector("h3").textContent).toBe("Sample product");
    expect(rows[0].textContent).toContain("A made up product.");
    expect(text("product-status")).toBe("No release in 90 days");
    expect(
      Array.from(rows[0].querySelectorAll("a")).map((a) =>
        a.getAttribute("href")
      )
    ).toEqual([SAMPLE.repo, `${SAMPLE.repo}/releases`]);
  });

  it("features nothing the list does not mark", () => {
    const { all } = load([{ ...GLASSOPS, featured: undefined }], FACTS);
    expect(all("product-feature")).toHaveLength(0);
    expect(all("product-row")).toHaveLength(1);
  });

  it("draws no section with no products", () => {
    expect(load([], FACTS).all("products-heading")).toHaveLength(0);
  });

  it("dates the facts when the read is old, on the card and on a row", () => {
    const { text } = load([GLASSOPS, SAMPLE], { ...FACTS, stale: true });
    expect(text("product-basis")).toBe(
      "As of Dec 17, 2026. GitHub could not be read at the last build."
    );
    expect(text("product-status")).toBe(
      "No release in 90 days as of Dec 17, 2026"
    );
  });

  it("names the state on the copy of the site that runs on Salesforce", () => {
    const { all, text } = load([GLASSOPS, SAMPLE], null);
    expect(all("product-facts")).toHaveLength(0);
    expect(all("product-status")).toHaveLength(0);
    expect(all("product-basis")[0].dataset.state).toBe("org");
    expect(text("product-basis")).toBe(
      "This copy of my site runs on Salesforce and does not read GitHub. See the releases for the current version."
    );
  });

  it("names the state of a product the last good read did not know", () => {
    const { all, text } = load([GLASSOPS], {
      ...FACTS,
      stale: true,
      products: {}
    });
    expect(all("product-facts")).toHaveLength(0);
    expect(all("product-basis")[0].dataset.state).toBe("missing");
    expect(text("product-basis")).toBe(
      "GitHub could not be read at the last build, so no version is shown yet."
    );
  });

  it("sends one event for a click through to a product page, and none for GitHub links", () => {
    const { all, trackEvent } = load(
      [GLASSOPS, { ...SAMPLE, page: "sample" }],
      FACTS
    );
    all("product-page-link").forEach((link) => link.click());
    expect(trackEvent.mock.calls).toEqual([
      [
        "product_link_followed",
        { product: "glassops", featured: true, place: "section" }
      ],
      [
        "product_link_followed",
        { product: "sample", featured: false, place: "section" }
      ]
    ]);
    all("product-row")[0].querySelector(`a[href="${SAMPLE.repo}"]`).click();
    expect(trackEvent).toHaveBeenCalledTimes(2);
  });

  it("shows the deploy count only when the org counted it", async () => {
    const { text, wire } = load([GLASSOPS], FACTS);
    expect(text("product-figure")).toBeNull();
    wire.emit([card("stored")]);
    await flush();
    expect(text("product-figure")).toBeNull();
    wire.emit([card("GlassOps deploys")]);
    await flush();
    expect(text("product-figure")).toBe(
      "57 production deploys signed and verified"
    );
  });
});
