/**
 * @description       : Unit tests for the home page's GlassOps section: its words, who does what,
 *                      the two figures from the governance evidence, its links, and a row for any
 *                      product that is not featured.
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
    "@salesforce/apex/GovernanceController.getGovernanceEvidence",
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
    require("@salesforce/apex/GovernanceController.getGovernanceEvidence").default;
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
describe("c-product-section", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
  });

  it("says how AI is governed and who does what", () => {
    const { all, text } = load([GLASSOPS], FACTS);
    expect(text("products-heading")).toBe("GlassOps, and how AI is governed");
    expect(text("products-intro")).toBe(
      "AI tools write much of the code. I design, review and approve every change, and GlassOps refuses to deploy one without a signed permit."
    );
    expect(
      Array.from(all("roles")[0].querySelectorAll("dt")).map(
        (term) => term.textContent
      )
    ).toEqual(["AI tools", "Me", "GlassOps"]);
    expect(all("product-rows")).toHaveLength(0);
    expect(all("product-page-link")[0].getAttribute("href")).toBe(
      "/portfolio/glassops"
    );
    const code = all("product-code-link")[0];
    expect(code.getAttribute("href")).toBe(GLASSOPS.repo);
    expect(code.getAttribute("rel")).toBe("noopener noreferrer");
    expect(text("product-code-link")).toBe(
      "GlassOps on GitHub, opens in a new tab"
    );
  });

  it("shows the governed deploys and the refused drills once the evidence is read", async () => {
    const { all, text, wire } = load([GLASSOPS], FACTS);
    expect(all("figures")).toHaveLength(0);
    wire.emit({
      governedTotal: 1079,
      runs: [
        { workflow: "deploy" },
        { workflow: "drill" },
        null,
        { workflow: "drill" }
      ]
    });
    await flush();
    expect(text("governed-deploys")).toBe(
      "governed production deploys since Nov 18, 20261,079"
    );
    expect(text("refused-drills")).toBe("drills it refused on purpose2");
  });

  it("counts the figures up when they come into view, then rests on the real ones", async () => {
    const realObserver = window.IntersectionObserver;
    const realMatchMedia = window.matchMedia;
    const frames = [];
    let seen;
    window.IntersectionObserver = class {
      constructor(callback) {
        seen = callback;
      }

      observe() {}

      disconnect() {}
    };
    window.matchMedia = () => ({ matches: false });
    window.scrollY = 400;
    const raf = jest
      .spyOn(window, "requestAnimationFrame")
      .mockImplementation((fn) => frames.push(fn));
    try {
      const { all, wire } = load([GLASSOPS], FACTS);
      wire.emit({ governedTotal: 1079, runs: [{ workflow: "drill" }] });
      await flush();
      const [deploys] = all("governed-deploys");
      seen([{ isIntersecting: true }]);
      await flush();
      const live = deploys.querySelector(".count-live");
      expect(live.textContent).toBe("0");
      expect(live.getAttribute("aria-hidden")).toBe("true");
      expect(deploys.querySelector(".count-final").textContent).toBe("1,079");
      frames.shift()(0);
      frames.shift()(900);
      await flush();
      expect(deploys.querySelector(".count-live")).toBeNull();
      expect(deploys.querySelector("dd").textContent).toBe("1,079");
    } finally {
      raf.mockRestore();
      window.IntersectionObserver = realObserver;
      window.matchMedia = realMatchMedia;
      window.scrollY = 0;
    }
  });

  it("leaves out a figure it cannot read", async () => {
    const { all, wire } = load([GLASSOPS], FACTS);
    wire.emit({ governedTotal: 4 });
    await flush();
    expect(all("governed-deploys")).toHaveLength(1);
    expect(all("refused-drills")).toHaveLength(0);
    wire.error();
    await flush();
    expect(all("figures")).toHaveLength(0);
  });

  it("keeps the featured card and adds a row with name, line, status and links", () => {
    const { all, text } = load([SAMPLE, GLASSOPS], FACTS);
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

  it("dates a row's status when the read is old", () => {
    const { text } = load([GLASSOPS, SAMPLE], { ...FACTS, stale: true });
    expect(text("product-status")).toBe(
      "No release in 90 days as of Dec 17, 2026"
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
});
