/**
 * @description       : Unit tests for pillarRail: six pills from the pillar list, each with its
 *                      name, a one word short name for a phone and no letter, the current
 *                      pill on each pillar route and on a page under one, no current pill off the
 *                      pillars, the eyebrow line, the route helpers, and tokens only in the CSS.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @Created           : 12/08/2026
 **/
import { readFileSync } from "fs";
import { join } from "path";
import { createElement } from "@lwc/engine-dom";
import PillarRail, {
  toRouteUrl,
  pillarForRoute,
  subPillForRoute,
  pillarEyebrow,
  currentRouteUrl
} from "c/pillarRail";
import { PILLARS } from "c/pillarData";

jest.mock(
  "@salesforce/community/basePath",
  () => ({ __esModule: true, default: "/portfolio" }),
  { virtual: true }
);

function at(path) {
  window.history.pushState({}, "", path);
}

function mount(props = {}) {
  const element = createElement("c-pillar-rail", { is: PillarRail });
  Object.assign(element, props);
  document.body.appendChild(element);
  return element;
}

const qa = (element, selector) =>
  Array.from(element.shadowRoot.querySelectorAll(selector));
const text = (node) => node.textContent.replace(/\s+/g, " ").trim();

describe("c-pillar-rail", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    at("/");
  });

  it("draws one link per pillar, in order, to each pillar's route", () => {
    at("/portfolio/governance");
    const element = mount();
    const nav = element.shadowRoot.querySelector("nav");
    expect(nav.getAttribute("aria-label")).toBe("The six pillars");
    const pills = qa(element, '[data-id="pill"]');
    expect(pills.map((a) => a.getAttribute("href"))).toEqual(
      PILLARS.map((pillar) => `/portfolio/${pillar.url}`)
    );
    // The visible text is the full name and then the short name for a phone, which CSS shows
    // one at a time. The short name is hidden from a screen reader.
    expect(pills.map((a) => text(a.querySelector(".pill-name")))).toEqual(
      PILLARS.map((pillar) => pillar.pageLabel)
    );
    expect(pills.map((a) => text(a.querySelector(".pill-short")))).toEqual(
      PILLARS.map((pillar) => pillar.shortLabel)
    );
    pills.forEach((a) => {
      expect(a.querySelector(".pill-short").getAttribute("aria-hidden")).toBe(
        "true"
      );
    });
  });

  it("shows no pillar letter on a pill", () => {
    const element = mount();
    expect(qa(element, ".pill-letter")).toHaveLength(0);
    PILLARS.forEach((pillar) => {
      qa(element, '[data-id="pill"]').forEach((a) => {
        expect(text(a)).not.toMatch(new RegExp(`^${pillar.letter} `));
      });
    });
  });

  it.each(PILLARS.map((pillar) => [pillar.url, pillar.key]))(
    "marks the current pill on %s",
    (url, key) => {
      at(`/portfolio/${url}`);
      const element = mount();
      const current = qa(element, '[aria-current="page"]');
      expect(current).toHaveLength(1);
      expect(current[0].dataset.key).toBe(key);
      expect(current[0].className).toContain("pill-current");
    }
  );

  it("joins API Reference to the API Lab and GlassOps to Governance, each its own link", () => {
    at("/portfolio/delivery");
    const element = mount();
    const subs = qa(element, '[data-id="sub-pill"]');
    expect(subs.map((a) => a.dataset.key)).toEqual([
      "api-reference",
      "glassops"
    ]);
    expect(subs.map((a) => a.getAttribute("href"))).toEqual([
      "/portfolio/api-lab/reference",
      "/portfolio/glassops"
    ]);
    expect(
      subs.map(
        (a) => a.closest("li").querySelector('[data-id="pill"]').dataset.key
      )
    ).toEqual(["api-lab", "governance"]);
    expect(subs.map((a) => text(a.querySelector(".sub-full")))).toEqual([
      "API Reference",
      "GlassOps"
    ]);
    expect(subs.map((a) => text(a.querySelector(".sub-short")))).toEqual([
      "Reference",
      "GlassOps"
    ]);
    // The short label is for sight only, so the link's name is the full label once.
    expect(
      subs.every(
        (a) =>
          a.querySelector(".sub-short").getAttribute("aria-hidden") === "true"
      )
    ).toBe(true);
    expect(qa(element, '[aria-current="page"]')).toHaveLength(1);
  });

  it("marks the API Reference half, and the API Lab group, on the API reference", () => {
    at("/portfolio/api-lab/reference");
    const element = mount();
    const current = qa(element, '[aria-current="page"]');
    expect(current.map((a) => a.dataset.key)).toEqual(["api-reference"]);
    expect(current[0].className).toContain("pill-current");
    const group = current[0].closest("li");
    expect(group.className).toContain("item-current");
    expect(group.querySelector('[data-id="pill"]').dataset.key).toBe("api-lab");
    expect(group.querySelector('[data-id="pill"]').className).toContain(
      "pill-current"
    );
    expect(qa(element, "li.item-current")).toHaveLength(1);
  });

  it("marks the GlassOps half, and the Governance group, on the GlassOps page", () => {
    at("/portfolio/glassops");
    const element = mount({ showEyebrow: true });
    const current = qa(element, '[aria-current="page"]');
    expect(current.map((a) => a.dataset.key)).toEqual(["glassops"]);
    const group = current[0].closest("li");
    expect(group.querySelector('[data-id="pill"]').dataset.key).toBe(
      "governance"
    );
    expect(qa(element, '[data-id="pill"]')).toHaveLength(PILLARS.length);
    expect(text(element.shadowRoot.querySelector('[data-id="eyebrow"]'))).toBe(
      "Pillar · Governance"
    );
  });

  it("marks the parent half, not the sub half, on the parent's own page", () => {
    at("/portfolio/api-lab");
    const element = mount();
    const current = qa(element, '[aria-current="page"]');
    expect(current.map((a) => a.dataset.key)).toEqual(["api-lab"]);
    const sub = qa(element, '[data-id="sub-pill"]')[0];
    expect(sub.getAttribute("aria-current")).toBeNull();
  });

  it("marks no pill on a page in no pillar", () => {
    at("/portfolio/contact");
    const element = mount({ showEyebrow: true });
    expect(qa(element, '[aria-current="page"]')).toHaveLength(0);
    expect(qa(element, '[data-id="pill"]')).toHaveLength(PILLARS.length);
    expect(element.shadowRoot.querySelector('[data-id="eyebrow"]')).toBeNull();
  });

  it("draws the pillar line only when asked", () => {
    at("/portfolio/api-lab/reference");
    const quiet = mount();
    expect(quiet.shadowRoot.querySelector('[data-id="eyebrow"]')).toBeNull();
    const shown = mount({ showEyebrow: true });
    expect(text(shown.shadowRoot.querySelector('[data-id="eyebrow"]'))).toBe(
      "Pillar · API Lab"
    );
  });

  it("keeps every pill's link name its full name, whatever the phone shows", () => {
    at("/portfolio/delivery");
    const element = mount();
    qa(element, '[data-id="pill"]').forEach((a) => {
      expect(a.getAttribute("aria-hidden")).toBeNull();
      expect(text(a.querySelector(".pill-name")).length).toBeGreaterThan(0);
    });
  });
});

describe("pillarRail helpers", () => {
  afterEach(() => at("/"));

  it("strips the base path and the slashes from a route", () => {
    expect(toRouteUrl("/portfolio/api-lab/reference/")).toBe(
      "api-lab/reference"
    );
    expect(toRouteUrl("/portfolio")).toBe("");
    expect(toRouteUrl("/delivery")).toBe("delivery");
    expect(toRouteUrl(undefined)).toBe("");
  });

  it("reads the route of the window", () => {
    at("/portfolio/ai-lab");
    expect(currentRouteUrl()).toBe("ai-lab");
  });

  it("finds a pillar by its route, a sub link or a page under it", () => {
    expect(pillarForRoute("business-architecture").key).toBe(
      "business-architecture"
    );
    expect(pillarForRoute("Governance").key).toBe("governance");
    expect(pillarForRoute("api-lab/reference").key).toBe("api-lab");
    expect(pillarForRoute("glassops").key).toBe("governance");
    expect(pillarForRoute("contact")).toBeUndefined();
    expect(pillarForRoute("")).toBeUndefined();
    expect(pillarForRoute("api-labs")).toBeUndefined();
  });

  it("finds a sub pill by its route", () => {
    expect(subPillForRoute("glassops").key).toBe("glassops");
    expect(subPillForRoute("/portfolio/api-lab/reference").key).toBe(
      "api-reference"
    );
    expect(subPillForRoute("api-lab")).toBeUndefined();
    expect(subPillForRoute("")).toBeUndefined();
  });

  it("words the eyebrow from the pillar list", () => {
    expect(pillarEyebrow(pillarForRoute("nonprofit-solutions"))).toBe(
      "Pillar · Solution Architecture"
    );
    expect(pillarEyebrow(undefined)).toBe("");
  });
});

describe("pillarRail placement", () => {
  const VIEWS = join(
    __dirname,
    "..",
    "..",
    "..",
    "digitalExperiences",
    "site",
    "Portfolio1",
    "sfdc_cms__view"
  );
  const HOSTS = {
    Business_Architecture: "business-architecture",
    Nonprofit_Solutions: "nonprofit-solutions",
    Delivery: "delivery",
    Glassops: "glassops",
    Governance: "governance",
    Api_Lab: "api-lab",
    Api_Reference: "api-lab/reference",
    Ai_Lab: "ai-lab"
  };

  function components(node, found = []) {
    if (node && typeof node === "object") {
      if (node.type === "component") {
        found.push(node);
      }
      (node.children || []).forEach((child) => components(child, found));
    }
    return found;
  }

  function placed(view) {
    const json = JSON.parse(
      readFileSync(join(VIEWS, view, "content.json"), "utf8")
    );
    return components(json.contentBody.component).filter((c) =>
      String(c.definition).startsWith("c:")
    );
  }

  it.each(Object.keys(HOSTS))(
    "places the rail once, first, on %s, with one pillar line",
    (view) => {
      const list = placed(view);
      const rails = list.filter((c) => c.definition === "c:pillarRail");
      expect(rails).toHaveLength(1);
      expect(list[0].definition).toBe("c:pillarRail");
      const intro = list.find((c) => c.definition === "c:pageIntro");
      const railLine = Boolean(rails[0].attributes?.showEyebrow);
      const line = pillarEyebrow(pillarForRoute(HOSTS[view]));
      // A page intro carries the pillar line itself. The API reference has no eyebrow of its
      // own, so its rail draws the line. The case header words its own line from the route.
      // Until the lab and Governance views drop the letter from their own line, a lettered
      // line counts as the same one.
      const introLine = intro
        ? intro.attributes.eyebrow.replace(/^Pillar [A-F] · /, "Pillar · ")
        : line;
      expect(introLine).toBe(line);
      expect(railLine).toBe(view === "Api_Reference");
    }
  );
});

describe("pillarRail CSS", () => {
  const css = readFileSync(join(__dirname, "..", "pillarRail.css"), "utf8");

  it("uses site tokens and no colour literals", () => {
    const rules = css.replace(/\/\*[\s\S]*?\*\//g, "");
    expect(rules).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(rules).not.toMatch(/rgba?\(/i);
  });

  it("shows the sub half as a short label under 700 px", () => {
    expect(css).toMatch(/\.pill-sub \.sub-full/);
    expect(css).toMatch(/\.pill-sub \.sub-short \{\s*display: inline;/);
  });

  it("shows the one word names under 700 px, wrapping rather than overflowing", () => {
    expect(css).toMatch(/@media \(max-width: 699\.98px\)/);
    expect(css).toMatch(/\.pill \.pill-name,\s*\.pill-sub \.sub-full/);
    expect(css).toMatch(/\.pill \.pill-short,\s*\.pill-sub \.sub-short/);
    expect(css).toMatch(/\.pills \{[^}]*display: flex;[^}]*flex-wrap: wrap;/);
    expect(css).toMatch(
      /\.item-joined:not\(\.item-current\) \.pill-sub \{\s*display: none;/
    );
  });
});
