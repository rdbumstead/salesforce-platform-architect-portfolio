/**
 * @description       : Unit tests for portfolioThemeLayout LWC: header navigation (Home, Resume,
 *                      the "How it's built" menu with the API reference, Docs, Contact), the
 *                      phone menu and how it holds the page still, the theme toggle and its crossfade, motion following the
 *                      system setting with no motion button, the header shadow, and Back to top
 *                      in the header, and the tour: the menu row that starts it, the bar under the
 *                      header, the page padding for the pinned bar and focus on arrival.
 *                      c/motionPreference is the real module.
 *                      c/pillarData is a fixed stand in.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @Created           : 10/21/2026
 **/
import { createElement } from "@lwc/engine-dom";
import PortfolioThemeLayout, {
  BACK_TO_TOP_SCREENS,
  BUILT_MENU_LABEL,
  DOCS_URL,
  GLASSOPS_URL,
  HERO_LOOKUP_MS,
  HERO_SELECTOR,
  PHONE_MENU_WIDTH,
  REVEAL_WAIT_MS,
  REVEAL_WAIT_TRIES,
  TESTIMONIALS_MENU_MIN,
  THEME_FADE_MS,
  TOUR_HEADING_POLL_MS,
  TOUR_HEADING_WAIT_MS,
  currentRouteUrl,
  findInContent,
  idSelector,
  isPhoneWidth,
  menuPassesScroll
} from "c/portfolioThemeLayout";
import { PILLARS, reset, setComingLetters } from "c/pillarData";
import { trackEvent } from "c/analyticsService";
import { CurrentPageReference } from "lightning/navigation";
import getApprovedTestimonials from "@salesforce/apex/TestimonialController.getApprovedTestimonials";

// The approved testimonials the menu counts, the same call the Testimonials page reads.
jest.mock(
  "@salesforce/apex/TestimonialController.getApprovedTestimonials",
  () => {
    const { createApexTestWireAdapter } = require("@salesforce/sfdx-lwc-jest");
    return { default: createApexTestWireAdapter(jest.fn()) };
  },
  { virtual: true }
);

// The page reference wire stands in for the site router's route changes.
jest.mock(
  "lightning/navigation",
  () => {
    const {
      createTestWireAdapter
    } = require("@salesforce/wire-service-jest-util");
    return {
      __esModule: true,
      CurrentPageReference: createTestWireAdapter(jest.fn())
    };
  },
  { virtual: true }
);

// A fixed five pillar list, all live unless a test marks some as coming with
// setComingLetters, so these tests pass before and after the pillarData flags change.
jest.mock(
  "c/pillarData",
  () => {
    const source = [
      [
        "business-architecture",
        "A",
        "Business Architecture",
        "Business Architecture",
        ["Employer Hub", "Data model"],
        "Process and data, education provider"
      ],
      [
        "nonprofit-solutions",
        "B",
        "Solution Architecture",
        "Solution Architecture",
        ["Solution design", "Decision matrix"],
        "Platform choice, literacy nonprofit"
      ],
      [
        "api-lab",
        "C",
        "API Lab",
        "Work Experience Verification API",
        ["Apex REST", "OAuth 2.0", "OpenAPI"],
        "Work Experience Verification API"
      ],
      [
        "ai-lab",
        "D",
        "AI Lab",
        "AI & Innovation",
        ["Grounded generation", "Fallback chain"],
        "AI & Innovation"
      ],
      [
        "delivery",
        "E",
        "Delivery",
        "Agile Delivery & DevOps",
        ["Jira", "GitHub Actions"],
        "Agile Delivery & DevOps"
      ]
    ];
    let coming = [];
    const build = () =>
      source.map(([key, letter, pageLabel, sasName, tags, menuNote]) => ({
        key,
        letter,
        pageLabel,
        sasName,
        menuNote,
        tags,
        url: key,
        href: `/portfolio/${key}`,
        summary: `${pageLabel} summary.`,
        tour: `${pageLabel} tour stop.`,
        tourMinutes: 2,
        code: letter === "C" ? "GET /sapi/health  200" : undefined,
        inProgress: coming.includes(letter),
        subLinks:
          letter === "C"
            ? [
                {
                  key: "api-reference",
                  label: "API reference",
                  url: "api-lab/reference",
                  href: "/portfolio/api-lab/reference"
                }
              ]
            : []
      }));
    return {
      __esModule: true,
      get PILLARS() {
        return build();
      },
      get LIVE_PILLARS() {
        return build().filter((pillar) => !pillar.inProgress);
      },
      get COMING_PILLARS() {
        return build().filter((pillar) => pillar.inProgress);
      },
      get TOUR_MINUTES() {
        return build()
          .filter((pillar) => !pillar.inProgress)
          .reduce((total, pillar) => total + pillar.tourMinutes, 0);
      },
      pillarByLetter: (letter) => build().find((p) => p.letter === letter),
      setComingLetters: (letters) => {
        coming = [...letters];
      },
      reset: () => {
        coming = [];
      }
    };
  },
  { virtual: true }
);

jest.mock(
  "@salesforce/community/basePath",
  () => ({ __esModule: true, default: "/portfolio" }),
  { virtual: true }
);

// c/analyticsService is mocked so this bundle tests on its own.
jest.mock(
  "c/analyticsService",
  () => ({
    __esModule: true,
    trackEvent: jest.fn(),
    EVENTS: {
      THEME_CHANGED: "theme_changed",
      BACK_TO_TOP_USED: "back_to_top_used",
      MOTION_TOGGLED: "motion_toggled"
    }
  }),
  { virtual: true }
);

// Every href the header links off the home page, in order: the brand, Home (the home
// page here), Resume, Skills, the Work menu (the home case studies, then the four case
// pages), the tour row (to the first stop), the five pillars, GlassOps,
// the API reference, then Docs, Testimonials and Contact.
const EXPECTED_HREFS = [
  "/portfolio/",
  "/portfolio/",
  "/portfolio/resume",
  "/portfolio/skills",
  "/portfolio/#case-studies",
  "/portfolio/nonprofit-solutions",
  "/portfolio/business-architecture",
  "/portfolio/delivery",
  "/portfolio/glassops",
  "/portfolio/business-architecture",
  "/portfolio/business-architecture",
  "/portfolio/nonprofit-solutions",
  "/portfolio/api-lab",
  "/portfolio/ai-lab",
  "/portfolio/delivery",
  "/portfolio/glassops",
  "/portfolio/api-lab/reference",
  "/portfolio/docs",
  "/portfolio/testimonials",
  "/portfolio/contact"
];

const NAV_LABELS = [
  "Home",
  "Resume",
  "Skills",
  "Work",
  "How it's built",
  "Docs",
  "Testimonials",
  "Contact"
];

const STORAGE_KEY = "portfolio-theme";
const realLocalStorage = window.localStorage;

function mockSystemTheme(dark) {
  const listeners = [];
  window.matchMedia = jest.fn().mockImplementation((query) => ({
    matches: dark && query === "(prefers-color-scheme: dark)",
    media: query,
    addEventListener: (type, fn) => listeners.push(fn),
    removeEventListener: jest.fn()
  }));
  return listeners;
}

function render(content = []) {
  const element = createElement("c-portfolio-theme-layout", {
    is: PortfolioThemeLayout
  });
  document.body.appendChild(element);
  // The test shadow polyfill does not assign light DOM added from a test to the slot, so the
  // content slot hands back the page content directly, as a browser's slot does on the site.
  const slot = element.shadowRoot.querySelector(".region-content slot");
  slot.assignedElements = () => content;
  return element;
}

/** Renders the layout once the testimonials call has answered with this many approved rows. */
async function renderApproved(count, content = []) {
  const element = render(content);
  getApprovedTestimonials.emit(
    Array.from({ length: count }, (_, i) => ({ key: `t${i}` }))
  );
  await Promise.resolve();
  return element;
}

function flush() {
  return Promise.resolve();
}

/**
 * Renders the layout so that its document click listener sees what it sees on the published
 * site: a composed path that starts at the layout host and holds nothing inside its shadow
 * root. Only that listener gets the short path, so the shadow tree dispatches as
 * usual.
 * @param {HTMLElement[]} [content] light DOM children for the default slot
 * @returns {HTMLElement} the layout
 */
function renderPublished(content = []) {
  const element = createElement("c-portfolio-theme-layout", {
    is: PortfolioThemeLayout
  });
  content.forEach((node) => element.appendChild(node));
  const shortPath = () => [
    element,
    document.body,
    document.documentElement,
    document,
    window
  ];
  const wrapped = new Map();
  const add = document.addEventListener.bind(document);
  const remove = document.removeEventListener.bind(document);
  jest
    .spyOn(document, "addEventListener")
    .mockImplementation((type, listener, options) => {
      if (type !== "click") {
        add(type, listener, options);
        return;
      }
      const proxy = (event) =>
        listener(
          new Proxy(event, {
            get: (target, key) => {
              if (key === "composedPath") {
                return shortPath;
              }
              const value = target[key];
              return typeof value === "function" ? value.bind(target) : value;
            }
          })
        );
      wrapped.set(listener, proxy);
      add(type, proxy, options);
    });
  jest
    .spyOn(document, "removeEventListener")
    .mockImplementation((type, listener, options) => {
      remove(type, wrapped.get(listener) || listener, options);
    });
  document.body.appendChild(element);
  return element;
}

function pressEscape(element) {
  element.shadowRoot
    .querySelector(".site-header")
    .dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true })
    );
}

function goTo(path) {
  window.history.pushState({}, "", path);
}

function navLabels(element) {
  return Array.from(
    element.shadowRoot.querySelectorAll(".nav-list > .nav-item")
  ).map((item) => item.querySelector(".nav-link").textContent.trim());
}

describe("c-portfolio-theme-layout", () => {
  beforeEach(() => {
    // Most tests run on an inner page, where the header lists Home.
    goTo("/portfolio/resume");
    mockSystemTheme(false);
    window.localStorage.clear();
    document.documentElement.removeAttribute("data-theme");
    document.documentElement.removeAttribute("data-motion");
  });

  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    // After the removals, so a wrapped document listener is removed through its wrapper.
    jest.restoreAllMocks();
    Object.defineProperty(window, "localStorage", {
      configurable: true,
      value: realLocalStorage
    });
    jest.clearAllMocks();
    reset();
  });

  describe("navigation", () => {
    it("links every site route from the brand, the pages and the Pillars menu", async () => {
      const element = await renderApproved(3);
      const brand = element.shadowRoot.querySelector(".site-brand");
      const nav = element.shadowRoot.querySelector('nav[aria-label="Primary"]');
      expect(nav).not.toBeNull();

      const hrefs = [
        brand.getAttribute("href"),
        ...Array.from(nav.querySelectorAll("a")).map((a) =>
          a.getAttribute("href")
        )
      ];
      expect(hrefs).toEqual(EXPECTED_HREFS);
    });

    it("lists Home, Resume, Skills, How it's built, Testimonials and Contact, with the name as the home link", async () => {
      const element = await renderApproved(3);
      const brand = element.shadowRoot.querySelector(".site-brand");
      expect(brand.textContent).toBe("Ryan Bumstead");
      expect(brand.getAttribute("href")).toBe("/portfolio/");
      expect(navLabels(element)).toEqual(NAV_LABELS);
      const home = element.shadowRoot.querySelector(
        '.nav-link[data-key="home"]'
      );
      expect(home.getAttribute("href")).toBe("/portfolio/");
      expect(home.getAttribute("aria-current")).toBeNull();
    });

    it("has no Work link, and links Skills and Testimonials to their pages", async () => {
      const element = await renderApproved(3);
      expect(element.shadowRoot.querySelector('[data-key="work"]')).toBeNull();
      expect(
        element.shadowRoot
          .querySelector('.nav-link[data-key="skills"]')
          .getAttribute("href")
      ).toBe("/portfolio/skills");
      expect(
        element.shadowRoot
          .querySelector('.nav-link[data-key="testimonials"]')
          .getAttribute("href")
      ).toBe("/portfolio/testimonials");
    });

    it("links Home to the home page and marks it as the current page, and only it, on the home page", async () => {
      goTo("/portfolio/");
      const element = await renderApproved(3);
      expect(navLabels(element)).toEqual(NAV_LABELS);
      const home = element.shadowRoot.querySelector(
        '.nav-link[data-key="home"]'
      );
      expect(home.getAttribute("href")).toBe("/portfolio/");
      expect(home.getAttribute("aria-current")).toBe("page");
      const brand = element.shadowRoot.querySelector(".site-brand");
      expect(brand.getAttribute("href")).toBe("/portfolio/");
      expect(brand.getAttribute("aria-current")).toBeNull();
      const current = element.shadowRoot.querySelectorAll(
        '[aria-current="page"]'
      );
      expect(current).toHaveLength(1);
      expect(current[0]).toBe(home);
    });

    it("reads the home page with or without the trailing slash", () => {
      goTo("/portfolio");
      expect(currentRouteUrl()).toBe("");
      goTo("/portfolio/");
      expect(currentRouteUrl()).toBe("");
      goTo("/portfolio/api-lab/reference/");
      expect(currentRouteUrl()).toBe("api-lab/reference");
    });

    it("shows the same links in the phone menu on the home page", async () => {
      goTo("/portfolio/");
      const element = await renderApproved(3);
      element.shadowRoot.querySelector(".menu-toggle").click();
      await flush();
      const nav = element.shadowRoot.querySelector("nav");
      expect(nav.classList.contains("site-nav_open")).toBe(true);
      expect(nav.querySelector(".nav-link").dataset.key).toBe("home");
      expect(navLabels(element)).toEqual(NAV_LABELS);
      expect(
        nav
          .querySelector('.nav-link[data-key="home"]')
          .getAttribute("aria-current")
      ).toBe("page");
    });

    it("moves aria-current off Home and onto the route when the route changes in place", async () => {
      goTo("/portfolio/");
      const element = render();
      const currentKeys = () =>
        Array.from(
          element.shadowRoot.querySelectorAll('[aria-current="page"]')
        ).map((link) => link.dataset.key);
      expect(currentKeys()).toEqual(["home"]);

      goTo("/portfolio/contact");
      // The test adapter's emit stands in for the router announcing the new route.
      // eslint-disable-next-line @lwc/lwc/no-unexpected-wire-adapter-usages
      CurrentPageReference.emit({
        type: "comm__namedPage",
        attributes: { name: "Contact__c" }
      });
      await flush();
      expect(currentKeys()).toEqual(["contact"]);
      expect(
        element.shadowRoot
          .querySelector('.nav-link[data-key="home"]')
          .getAttribute("href")
      ).toBe("/portfolio/");

      goTo("/portfolio/");
      window.dispatchEvent(new PopStateEvent("popstate"));
      await flush();
      expect(currentKeys()).toEqual(["home"]);
    });

    it("marks only the link to the page on screen with aria-current", () => {
      const element = render();
      const current = element.shadowRoot.querySelectorAll(
        '[aria-current="page"]'
      );
      expect(current).toHaveLength(1);
      expect(current[0].dataset.key).toBe("resume");
      expect(current[0].getAttribute("href")).toBe("/portfolio/resume");
    });

    it("marks the API reference link, not API Lab, on the API reference page", () => {
      goTo("/portfolio/api-lab/reference");
      const element = render();
      const current = element.shadowRoot.querySelectorAll(
        '[aria-current="page"]'
      );
      expect(current).toHaveLength(1);
      expect(current[0].dataset.key).toBe("api-reference");
      expect(current[0].classList.contains("docs-link")).toBe(true);
    });

    it("puts Testimonials then Contact after the How it's built menu, Contact last, linking /contact", async () => {
      const element = await renderApproved(3);
      const items = Array.from(
        element.shadowRoot.querySelectorAll(".nav-list > .nav-item")
      );
      const contact = items[items.length - 1].querySelector("a");
      expect(contact.textContent).toBe("Contact");
      expect(contact.getAttribute("href")).toBe("/portfolio/contact");
      expect(items[items.length - 2].querySelector("a").textContent).toBe(
        "Testimonials"
      );
      expect(items[items.length - 3].querySelector("a").textContent).toBe(
        "Docs"
      );
      expect(items[items.length - 4].classList.contains("pillars")).toBe(true);
    });

    it("keeps Testimonials out of the main menu with none approved and with two", async () => {
      const none = await renderApproved(0);
      expect(navLabels(none)).toEqual(
        NAV_LABELS.filter((l) => l !== "Testimonials")
      );
      expect(
        none.shadowRoot.querySelector('[data-key="testimonials"]')
      ).toBeNull();
      const two = await renderApproved(2);
      expect(navLabels(two)).not.toContain("Testimonials");
    });

    it("puts Testimonials in the main menu once three are approved", async () => {
      const element = await renderApproved(3);
      expect(navLabels(element)).toEqual(NAV_LABELS);
      const more = await renderApproved(5);
      expect(navLabels(more)).toContain("Testimonials");
      expect(TESTIMONIALS_MENU_MIN).toBe(3);
    });

    it("keeps Testimonials out while the testimonials call has not answered or fails", async () => {
      const element = render();
      expect(navLabels(element)).not.toContain("Testimonials");
      getApprovedTestimonials.error();
      await flush();
      expect(navLabels(element)).not.toContain("Testimonials");
    });

    it("draws the sticky header as blurred glass, opaque with no blur support or an open phone menu", () => {
      const css = require("fs")
        .readFileSync(
          require("path").join(__dirname, "..", "portfolioThemeLayout.css"),
          "utf8"
        )
        .replace(/\r\n/g, "\n");
      const start = css.indexOf(".site-header {");
      const rule = css.slice(start, css.indexOf("}", start));
      // Mostly opaque, so text under the bar is blurred and never reads through.
      expect(rule).toMatch(
        /background: color-mix\(in srgb, var\(--pf-bg\) 8\d%, transparent\);/
      );
      expect(rule).toMatch(
        /[^-]backdrop-filter: saturate\(1\.4\) blur\(12px\);/
      );
      expect(rule).toMatch(
        /-webkit-backdrop-filter: saturate\(1\.4\) blur\(12px\);/
      );
      expect(css).toMatch(
        /@supports not \(\s*\(backdrop-filter: blur\(1px\)\) or \(-webkit-backdrop-filter: blur\(1px\)\)\s*\) \{\s*\.site-header \{\s*background: var\(--pf-bg\);/
      );
      expect(css).toMatch(
        /\.site-header:has\(\.site-nav_open\) \{\s*background: var\(--pf-bg\);/
      );
    });

    it("stops listening for history changes when removed", () => {
      const remove = jest.spyOn(window, "removeEventListener");
      const element = render();
      document.body.removeChild(element);
      expect(remove).toHaveBeenCalledWith("popstate", expect.any(Function));
      remove.mockRestore();
    });

    it("lists pillars A to E from pillarData with their menu notes", () => {
      const element = render();
      const links = element.shadowRoot.querySelectorAll(".pillar-link");
      expect(links).toHaveLength(5);

      links.forEach((link, index) => {
        const pillar = PILLARS[index];
        expect(link.querySelector(".pillar-letter").textContent).toBe(
          pillar.letter
        );
        expect(link.querySelector(".pillar-label").textContent).toBe(
          pillar.pageLabel
        );
        expect(link.querySelector(".pillar-sas").textContent).toBe(
          pillar.menuNote
        );
        expect(link.getAttribute("href")).toBe(pillar.href);
      });
      expect(
        Array.from(links).map(
          (l) => l.querySelector(".pillar-letter").textContent
        )
      ).toEqual(["A", "B", "C", "D", "E"]);
    });

    it("marks no pillar as coming when every pillar is live", () => {
      const element = render();
      expect(element.shadowRoot.querySelector(".pillar-coming")).toBeNull();
    });

    it("marks the coming pillars and no other pillar", () => {
      setComingLetters(["A", "B"]);
      const element = render();
      const coming = Array.from(
        element.shadowRoot.querySelectorAll(".pillar-link")
      )
        .filter((link) => link.querySelector(".pillar-coming"))
        .map((link) => link.querySelector(".pillar-letter").textContent);
      expect(coming).toEqual(["A", "B"]);
      expect(
        element.shadowRoot.querySelector(".pillar-coming").textContent
      ).toBe("Coming");
    });

    it("lists the API reference as an item of its own, last in the menu", () => {
      const element = render();
      expect(element.shadowRoot.querySelector(".pillar-sub-link")).toBeNull();
      const items = element.shadowRoot.querySelectorAll(".pillar-menu > li");
      const last = items[items.length - 1].querySelector("a");
      expect(last.dataset.key).toBe("api-reference");
      expect(last.querySelector(".pillar-label").textContent).toBe(
        "API reference"
      );
      expect(last.querySelector(".pillar-sas").textContent).toBe(
        "API Lab, every endpoint and response"
      );
      expect(last.getAttribute("href")).toBe("/portfolio/api-lab/reference");
    });

    it("names the menu and its button How it's built", () => {
      const element = render();
      const toggle = element.shadowRoot.querySelector(".pillars-toggle");
      expect(toggle.textContent.trim()).toBe(BUILT_MENU_LABEL);
      expect(BUILT_MENU_LABEL).toBe("How it's built");
      expect(
        element.shadowRoot
          .querySelector(".pillar-menu")
          .getAttribute("aria-label")
      ).toBe("How it's built");
    });

    it("exposes an unnamed content slot plus header and footer slots", () => {
      const element = render();
      const slots = Array.from(element.shadowRoot.querySelectorAll("slot")).map(
        (slot) => slot.getAttribute("name")
      );
      expect(slots).toEqual(["header", null, "footer"]);
    });
  });

  describe("Pillars menu", () => {
    it("opens from its button and closes on Escape with focus back on the button", async () => {
      const element = render();
      const button = element.shadowRoot.querySelector(".pillars-toggle");
      const menu = element.shadowRoot.querySelector(".pillar-menu");

      expect(button.getAttribute("aria-expanded")).toBe("false");
      expect(menu.hidden).toBe(true);

      button.click();
      await flush();
      expect(button.getAttribute("aria-expanded")).toBe("true");
      expect(menu.hidden).toBe(false);

      pressEscape(element);
      await flush();
      expect(button.getAttribute("aria-expanded")).toBe("false");
      expect(menu.hidden).toBe(true);
      expect(element.shadowRoot.activeElement).toBe(button);
    });

    it("closes when the visitor clicks outside it", async () => {
      const element = render();
      const button = element.shadowRoot.querySelector(".pillars-toggle");
      button.click();
      await flush();
      expect(button.getAttribute("aria-expanded")).toBe("true");

      document.body.click();
      await flush();
      expect(button.getAttribute("aria-expanded")).toBe("false");
    });

    it("closes after a pillar is chosen", async () => {
      const element = render();
      const button = element.shadowRoot.querySelector(".pillars-toggle");
      button.click();
      await flush();

      const link = element.shadowRoot.querySelector(".pillar-link");
      // jsdom does not navigate, so stop the default action and keep the test output clean.
      link.addEventListener("click", (event) => event.preventDefault());
      link.click();
      await flush();
      expect(button.getAttribute("aria-expanded")).toBe("false");
    });
  });

  describe("Pillars menu with the path the published site gives the document", () => {
    it("stays open after the click that opened it", async () => {
      const element = renderPublished();
      const button = element.shadowRoot.querySelector(".pillars-toggle");
      const menu = element.shadowRoot.querySelector(".pillar-menu");

      button.click();
      await flush();
      expect(button.getAttribute("aria-expanded")).toBe("true");
      expect(menu.hidden).toBe(false);
    });

    it("stays open on a click inside the menu that is not a link", async () => {
      const element = renderPublished();
      const button = element.shadowRoot.querySelector(".pillars-toggle");
      button.click();
      await flush();

      element.shadowRoot.querySelector(".pillar-menu").click();
      await flush();
      expect(button.getAttribute("aria-expanded")).toBe("true");
    });

    it("closes on a click on the page content in the slot", async () => {
      const content = document.createElement("p");
      const element = renderPublished([content]);
      const button = element.shadowRoot.querySelector(".pillars-toggle");
      button.click();
      await flush();
      expect(button.getAttribute("aria-expanded")).toBe("true");

      content.click();
      await flush();
      expect(button.getAttribute("aria-expanded")).toBe("false");
      expect(element.shadowRoot.querySelector(".pillar-menu").hidden).toBe(
        true
      );
    });

    it("closes on a click elsewhere in the document", async () => {
      const element = renderPublished();
      const button = element.shadowRoot.querySelector(".pillars-toggle");
      button.click();
      await flush();

      document.body.click();
      await flush();
      expect(button.getAttribute("aria-expanded")).toBe("false");
    });

    it("closes on Escape with focus back on the toggle", async () => {
      const element = renderPublished();
      const button = element.shadowRoot.querySelector(".pillars-toggle");
      button.click();
      await flush();

      pressEscape(element);
      await flush();
      expect(button.getAttribute("aria-expanded")).toBe("false");
      expect(element.shadowRoot.activeElement).toBe(button);
    });

    it("closes on Escape pressed with the focus outside the header, as after a click in Safari", async () => {
      const element = renderPublished();
      const button = element.shadowRoot.querySelector(".pillars-toggle");
      button.click();
      await flush();
      expect(button.getAttribute("aria-expanded")).toBe("true");

      document.body.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true })
      );
      await flush();
      expect(button.getAttribute("aria-expanded")).toBe("false");
      expect(element.shadowRoot.querySelector(".pillar-menu").hidden).toBe(
        true
      );
      expect(element.shadowRoot.activeElement).toBe(button);
    });

    it("leaves the menu alone on other keys pressed outside the header", async () => {
      const element = renderPublished();
      const button = element.shadowRoot.querySelector(".pillars-toggle");
      button.click();
      await flush();

      document.body.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true })
      );
      await flush();
      expect(button.getAttribute("aria-expanded")).toBe("true");
    });

    it("closes after a pillar link is followed and opens again on the next click", async () => {
      const element = renderPublished();
      const button = element.shadowRoot.querySelector(".pillars-toggle");
      button.click();
      await flush();

      const link = element.shadowRoot.querySelector(".pillar-link");
      link.addEventListener("click", (event) => event.preventDefault());
      link.click();
      await flush();
      expect(button.getAttribute("aria-expanded")).toBe("false");

      button.click();
      await flush();
      expect(button.getAttribute("aria-expanded")).toBe("true");
    });

    it("toggles closed on a second click of the toggle", async () => {
      const element = renderPublished();
      const button = element.shadowRoot.querySelector(".pillars-toggle");
      button.click();
      await flush();
      button.click();
      await flush();
      expect(button.getAttribute("aria-expanded")).toBe("false");
    });
  });

  describe("phone menu", () => {
    it("toggles, closes on Escape and returns focus to the menu button", async () => {
      const element = render();
      const button = element.shadowRoot.querySelector(".menu-toggle");
      const nav = element.shadowRoot.querySelector("nav");

      expect(button.getAttribute("aria-expanded")).toBe("false");
      expect(button.getAttribute("aria-label")).toBe("Open menu");
      expect(nav.classList.contains("site-nav_open")).toBe(false);

      button.click();
      await flush();
      expect(button.getAttribute("aria-expanded")).toBe("true");
      expect(button.getAttribute("aria-label")).toBe("Close menu");
      expect(nav.classList.contains("site-nav_open")).toBe(true);

      pressEscape(element);
      await flush();
      expect(button.getAttribute("aria-expanded")).toBe("false");
      expect(nav.classList.contains("site-nav_open")).toBe(false);
      expect(element.shadowRoot.activeElement).toBe(button);
    });

    it("moves focus to its first link when it opens, and back to its button on Escape", async () => {
      const element = render();
      const button = element.shadowRoot.querySelector(".menu-toggle");
      button.click();
      await flush();
      const first = element.shadowRoot.querySelector(".site-nav .nav-link");
      expect(first.dataset.key).toBe("home");
      expect(element.shadowRoot.activeElement).toBe(first);

      pressEscape(element);
      await flush();
      expect(element.shadowRoot.activeElement).toBe(button);

      // Closing from the button leaves focus where it is.
      button.click();
      await flush();
      button.focus();
      button.click();
      await flush();
      expect(element.shadowRoot.activeElement).toBe(button);
    });

    it("closes the Pillars menu first, then the phone menu, on two presses of Escape", async () => {
      const element = render();
      const menuButton = element.shadowRoot.querySelector(".menu-toggle");
      const pillarsButton = element.shadowRoot.querySelector(".pillars-toggle");
      menuButton.click();
      await flush();
      pillarsButton.click();
      await flush();

      pressEscape(element);
      await flush();
      expect(pillarsButton.getAttribute("aria-expanded")).toBe("false");
      expect(menuButton.getAttribute("aria-expanded")).toBe("true");

      pressEscape(element);
      await flush();
      expect(menuButton.getAttribute("aria-expanded")).toBe("false");
    });

    it("closes after a page link is chosen", async () => {
      const element = render();
      const button = element.shadowRoot.querySelector(".menu-toggle");
      button.click();
      await flush();

      const link = element.shadowRoot.querySelector(".nav-link");
      expect(link.dataset.key).toBe("home");
      link.addEventListener("click", (event) => event.preventDefault());
      link.click();
      await flush();
      expect(button.getAttribute("aria-expanded")).toBe("false");
    });
  });

  describe("phone menu holds the page still", () => {
    const realWidth = window.innerWidth;

    function setWidth(width) {
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        value: width
      });
    }

    function box(element, top, bottom) {
      element.getBoundingClientRect = () => ({
        top,
        bottom,
        left: 0,
        right: 390,
        width: 390,
        height: bottom - top
      });
    }

    function scrollBox(element, { scrollHeight, clientHeight, scrollTop }) {
      Object.defineProperty(element, "scrollHeight", {
        configurable: true,
        value: scrollHeight
      });
      Object.defineProperty(element, "clientHeight", {
        configurable: true,
        value: clientHeight
      });
      Object.defineProperty(element, "scrollTop", {
        configurable: true,
        writable: true,
        value: scrollTop
      });
    }

    // A touch event with one finger at x, y, or with every finger in a list of [x, y] points.
    function touch(target, type, x, y) {
      const points = Array.isArray(x) ? x : [[x, y]];
      const event = new CustomEvent(type, {
        bubbles: true,
        cancelable: true,
        composed: true
      });
      Object.defineProperty(event, "touches", {
        value: points.map(([clientX, clientY]) => ({ clientX, clientY }))
      });
      target.dispatchEvent(event);
      return event;
    }

    // A finger drag from y0 to y1. Returns the move event, so a test reads whether it was cancelled.
    function swipe(target, x, y0, y1) {
      touch(target, "touchstart", x, y0);
      return touch(target, "touchmove", x, y1);
    }

    function wheel(target, x, y, deltaY, ctrlKey = false) {
      const event = new WheelEvent("wheel", {
        bubbles: true,
        cancelable: true,
        composed: true,
        clientX: x,
        clientY: y,
        deltaY,
        ctrlKey
      });
      target.dispatchEvent(event);
      return event;
    }

    async function openMenu(element) {
      element.shadowRoot.querySelector(".menu-toggle").click();
      await flush();
      const nav = element.shadowRoot.querySelector(".site-nav");
      // The menu sits from 54 px to 500 px on a 390 x 560 screen.
      box(nav, 54, 500);
      return nav;
    }

    beforeEach(() => {
      setWidth(390);
    });

    afterEach(() => {
      setWidth(realWidth);
    });

    it("tells when a scroll over the menu would reach the page", () => {
      const list = document.createElement("div");
      expect(menuPassesScroll(null, 10)).toBe(true);

      scrollBox(list, { scrollHeight: 300, clientHeight: 300, scrollTop: 0 });
      expect(menuPassesScroll(list, 10)).toBe(true);
      expect(menuPassesScroll(list, -10)).toBe(true);

      scrollBox(list, { scrollHeight: 800, clientHeight: 400, scrollTop: 100 });
      expect(menuPassesScroll(list, 10)).toBe(false);
      expect(menuPassesScroll(list, -10)).toBe(false);
      expect(menuPassesScroll(list, 0)).toBe(false);

      scrollBox(list, { scrollHeight: 800, clientHeight: 400, scrollTop: 0 });
      expect(menuPassesScroll(list, -10)).toBe(true);
      expect(menuPassesScroll(list, 10)).toBe(false);

      scrollBox(list, { scrollHeight: 800, clientHeight: 400, scrollTop: 400 });
      expect(menuPassesScroll(list, 10)).toBe(true);
      expect(menuPassesScroll(list, -10)).toBe(false);
    });

    it("knows the phone width from the window", () => {
      setWidth(PHONE_MENU_WIDTH - 1);
      expect(isPhoneWidth()).toBe(true);
      setWidth(PHONE_MENU_WIDTH);
      expect(isPhoneWidth()).toBe(false);
    });

    it("leaves page scrolling alone while the menu is closed", () => {
      const element = render();
      const main = element.shadowRoot.querySelector(".region-content");
      expect(swipe(main, 200, 400, 300).defaultPrevented).toBe(false);
      expect(wheel(main, 200, 400, 100).defaultPrevented).toBe(false);
    });

    it("cancels a swipe or wheel on the page behind the open menu, and stops once it closes", async () => {
      const element = render();
      await openMenu(element);
      const main = element.shadowRoot.querySelector(".region-content");
      // Below the menu, on the page.
      expect(swipe(main, 200, 540, 520).defaultPrevented).toBe(true);
      expect(wheel(main, 200, 540, 100).defaultPrevented).toBe(true);

      element.shadowRoot.querySelector(".menu-toggle").click();
      await flush();
      expect(swipe(main, 200, 540, 520).defaultPrevented).toBe(false);
      expect(wheel(main, 200, 540, 100).defaultPrevented).toBe(false);
    });

    it("cancels a swipe inside a menu that has nothing to scroll", async () => {
      const element = render();
      const nav = await openMenu(element);
      scrollBox(nav, { scrollHeight: 446, clientHeight: 446, scrollTop: 0 });
      const link = nav.querySelector(".nav-link");
      expect(swipe(link, 200, 300, 200).defaultPrevented).toBe(true);
      expect(wheel(link, 200, 300, 100).defaultPrevented).toBe(true);
    });

    it("lets a menu that is taller than the screen scroll, and holds it at either end", async () => {
      const element = render();
      const nav = await openMenu(element);
      const link = nav.querySelector(".nav-link");

      scrollBox(nav, { scrollHeight: 800, clientHeight: 446, scrollTop: 100 });
      expect(swipe(link, 200, 300, 200).defaultPrevented).toBe(false);
      expect(swipe(link, 200, 200, 300).defaultPrevented).toBe(false);
      expect(wheel(link, 200, 300, 100).defaultPrevented).toBe(false);

      scrollBox(nav, { scrollHeight: 800, clientHeight: 446, scrollTop: 354 });
      expect(swipe(link, 200, 300, 200).defaultPrevented).toBe(true);
      expect(wheel(link, 200, 300, 100).defaultPrevented).toBe(true);
      expect(swipe(link, 200, 200, 300).defaultPrevented).toBe(false);

      scrollBox(nav, { scrollHeight: 800, clientHeight: 446, scrollTop: 0 });
      expect(swipe(link, 200, 200, 300).defaultPrevented).toBe(true);
      expect(wheel(link, 200, 300, -100).defaultPrevented).toBe(true);
    });

    it("ends the menu at the bottom of the screen from the measured header", async () => {
      const element = render();
      const header = element.shadowRoot.querySelector(".site-header");
      header.getBoundingClientRect = () => ({
        top: 0,
        bottom: 511,
        height: 511
      });
      await openMenu(element);
      // A render reads the boxes again.
      element.shadowRoot.querySelector(".pillars-toggle").click();
      await flush();
      await flush();
      const nav = element.shadowRoot.querySelector(".site-nav");
      expect(nav.getAttribute("style")).toBe("--site-menu-room: 65px;");

      element.shadowRoot.querySelector(".menu-toggle").click();
      await flush();
      expect(nav.getAttribute("style") || "").toBe("");
    });

    it("closes on a route change and gives the page back", async () => {
      const element = render();
      await openMenu(element);
      const main = element.shadowRoot.querySelector(".region-content");
      const button = element.shadowRoot.querySelector(".menu-toggle");

      goTo("/portfolio/contact");
      // eslint-disable-next-line @lwc/lwc/no-unexpected-wire-adapter-usages
      CurrentPageReference.emit({
        type: "comm__namedPage",
        attributes: { name: "Contact__c" }
      });
      await flush();
      expect(button.getAttribute("aria-expanded")).toBe("false");
      expect(swipe(main, 200, 540, 520).defaultPrevented).toBe(false);

      await openMenu(element);
      goTo("/portfolio/skills");
      window.dispatchEvent(new PopStateEvent("popstate"));
      await flush();
      expect(button.getAttribute("aria-expanded")).toBe("false");
      expect(swipe(main, 200, 540, 520).defaultPrevented).toBe(false);
    });

    it("stays open on a resize at phone width and closes on a resize to 960 px and up", async () => {
      const element = render();
      await openMenu(element);
      const main = element.shadowRoot.querySelector(".region-content");
      const button = element.shadowRoot.querySelector(".menu-toggle");

      setWidth(375);
      window.dispatchEvent(new CustomEvent("resize"));
      await flush();
      expect(button.getAttribute("aria-expanded")).toBe("true");
      expect(swipe(main, 200, 540, 520).defaultPrevented).toBe(true);

      setWidth(820);
      window.dispatchEvent(new CustomEvent("resize"));
      await flush();
      expect(button.getAttribute("aria-expanded")).toBe("true");
      expect(swipe(main, 200, 540, 520).defaultPrevented).toBe(true);

      setWidth(PHONE_MENU_WIDTH);
      window.dispatchEvent(new CustomEvent("resize"));
      await flush();
      expect(button.getAttribute("aria-expanded")).toBe("false");
      expect(swipe(main, 200, 540, 520).defaultPrevented).toBe(false);
    });

    it("never blocks a two finger pinch zoom over the open menu or the page", async () => {
      const element = render();
      const nav = await openMenu(element);
      scrollBox(nav, { scrollHeight: 446, clientHeight: 446, scrollTop: 0 });
      const link = nav.querySelector(".nav-link");
      const main = element.shadowRoot.querySelector(".region-content");

      for (const target of [link, main]) {
        touch(target, "touchstart", [
          [150, 300],
          [250, 300]
        ]);
        const pinch = touch(target, "touchmove", [
          [120, 280],
          [280, 320]
        ]);
        expect(pinch.defaultPrevented).toBe(false);
      }

      // One finger lifts and the other moves on: the guard starts clean and holds the page.
      expect(touch(main, "touchmove", 200, 530).defaultPrevented).toBe(true);
      expect(touch(main, "touchmove", 200, 510).defaultPrevented).toBe(true);
    });

    it("never blocks a zoom by Ctrl and the wheel or a trackpad pinch", async () => {
      const element = render();
      const nav = await openMenu(element);
      scrollBox(nav, { scrollHeight: 446, clientHeight: 446, scrollTop: 0 });
      const main = element.shadowRoot.querySelector(".region-content");
      const link = nav.querySelector(".nav-link");
      expect(wheel(main, 200, 540, 100, true).defaultPrevented).toBe(false);
      expect(wheel(link, 200, 300, -100, true).defaultPrevented).toBe(false);
      expect(wheel(main, 200, 540, 100).defaultPrevented).toBe(true);
    });

    it("does not hold the page at 960 px and up, even with the menu state open", async () => {
      const element = render();
      await openMenu(element);
      setWidth(1024);
      const main = element.shadowRoot.querySelector(".region-content");
      expect(swipe(main, 200, 540, 520).defaultPrevented).toBe(false);
      expect(wheel(main, 200, 540, 100).defaultPrevented).toBe(false);
    });

    it("stops listening once the layout leaves the page", async () => {
      const element = render();
      await openMenu(element);
      const wrapper = element.shadowRoot.querySelector(
        ".portfolio-layout-wrapper"
      );
      const removed = jest.spyOn(wrapper, "removeEventListener");
      document.body.removeChild(element);
      expect(removed.mock.calls.map(([type]) => type).sort()).toEqual([
        "touchmove",
        "touchstart",
        "wheel"
      ]);
    });
  });

  describe("theme toggle", () => {
    it("follows a light system setting and sets no attribute until the visitor chooses", () => {
      const element = render();
      const toggle = element.shadowRoot.querySelector(".theme-toggle");
      expect(toggle.getAttribute("aria-label")).toBe("Dark theme");
      expect(toggle.getAttribute("aria-pressed")).toBe("false");
      expect(document.documentElement.hasAttribute("data-theme")).toBe(false);
      expect(element.hasAttribute("data-theme")).toBe(false);
    });

    it("follows a dark system setting", () => {
      mockSystemTheme(true);
      const element = render();
      const toggle = element.shadowRoot.querySelector(".theme-toggle");
      expect(toggle.getAttribute("aria-pressed")).toBe("true");
      expect(element.shadowRoot.querySelector(".icon-sun")).not.toBeNull();
      expect(document.documentElement.hasAttribute("data-theme")).toBe(false);
    });

    it("sets data-theme and storage on each press", async () => {
      const element = render();
      const toggle = element.shadowRoot.querySelector(".theme-toggle");

      toggle.click();
      await flush();
      expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
      expect(element.getAttribute("data-theme")).toBe("dark");
      expect(window.localStorage.getItem(STORAGE_KEY)).toBe("dark");
      expect(toggle.getAttribute("aria-pressed")).toBe("true");
      expect(toggle.getAttribute("title")).toBe("Switch to light theme");

      toggle.click();
      await flush();
      expect(document.documentElement.getAttribute("data-theme")).toBe("light");
      expect(element.getAttribute("data-theme")).toBe("light");
      expect(window.localStorage.getItem(STORAGE_KEY)).toBe("light");
      expect(toggle.getAttribute("aria-pressed")).toBe("false");
    });

    it("sends theme_changed with the new theme on each press", async () => {
      const element = render();
      const toggle = element.shadowRoot.querySelector(".theme-toggle");
      expect(trackEvent).not.toHaveBeenCalled();

      toggle.click();
      await flush();
      expect(trackEvent).toHaveBeenLastCalledWith("theme_changed", {
        theme: "dark"
      });

      toggle.click();
      await flush();
      expect(trackEvent).toHaveBeenLastCalledWith("theme_changed", {
        theme: "light"
      });
      expect(trackEvent).toHaveBeenCalledTimes(2);
    });

    it("applies a saved choice on load over the system setting", () => {
      mockSystemTheme(true);
      window.localStorage.setItem(STORAGE_KEY, "light");
      const element = render();
      expect(document.documentElement.getAttribute("data-theme")).toBe("light");
      expect(element.getAttribute("data-theme")).toBe("light");
      expect(
        element.shadowRoot
          .querySelector(".theme-toggle")
          .getAttribute("aria-pressed")
      ).toBe("false");
    });

    it("ignores a saved value that is not light or dark", () => {
      window.localStorage.setItem(STORAGE_KEY, "sepia");
      render();
      expect(document.documentElement.hasAttribute("data-theme")).toBe(false);
    });

    it("keeps working when localStorage throws on every call", async () => {
      Object.defineProperty(window, "localStorage", {
        configurable: true,
        value: {
          getItem: () => {
            throw new Error("SecurityError");
          },
          setItem: () => {
            throw new Error("QuotaExceededError");
          }
        }
      });
      const element = render();
      const toggle = element.shadowRoot.querySelector(".theme-toggle");
      expect(toggle.getAttribute("aria-pressed")).toBe("false");

      toggle.click();
      await flush();
      expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
      expect(toggle.getAttribute("aria-pressed")).toBe("true");
    });

    it("keeps working where matchMedia is missing", () => {
      delete window.matchMedia;
      const element = render();
      expect(
        element.shadowRoot
          .querySelector(".theme-toggle")
          .getAttribute("aria-pressed")
      ).toBe("false");
    });

    it("updates the toggle state when the system setting changes", async () => {
      const listeners = mockSystemTheme(false);
      const element = render();
      listeners.forEach((fn) => fn({ matches: true }));
      await flush();
      expect(
        element.shadowRoot
          .querySelector(".theme-toggle")
          .getAttribute("aria-pressed")
      ).toBe("true");
    });
  });
  describe("Work menu", () => {
    function parts(element) {
      return {
        button: element.shadowRoot.querySelector(".work-toggle"),
        menu: element.shadowRoot.querySelector(".work-menu"),
        built: element.shadowRoot.querySelector(".pillars-toggle"),
        builtMenu: element.shadowRoot.querySelector(".pillar-menu")
      };
    }

    it("sits beside the How it's built menu, named Work, and starts closed", () => {
      const element = render();
      const { button, menu } = parts(element);
      expect(button.textContent.trim()).toBe("Work");
      expect(button.getAttribute("aria-expanded")).toBe("false");
      expect(button.getAttribute("aria-controls")).toBe(menu.id);
      expect(menu.id).toContain("work-menu");
      expect(menu.getAttribute("aria-label")).toBe("Work");
      expect(menu.hidden).toBe(true);
    });

    it("lists the home case studies and the four case pages", () => {
      const element = render();
      const links = Array.from(
        element.shadowRoot.querySelectorAll(".work-menu .work-link")
      ).map((a) => [
        a.querySelector(".pillar-label").textContent,
        a.getAttribute("href")
      ]);
      expect(links).toEqual([
        ["Case studies", "/portfolio/#case-studies"],
        ["Solution Architecture", "/portfolio/nonprofit-solutions"],
        ["Business Architecture", "/portfolio/business-architecture"],
        ["Delivery", "/portfolio/delivery"],
        ["GlassOps", "/portfolio/glassops"]
      ]);
    });

    it("describes the home case studies without a count, so it never disagrees with the home page", () => {
      const element = render();
      const first = element.shadowRoot.querySelector(
        ".work-menu .work-link .pillar-sas"
      );
      expect(first.textContent).toBe("The case studies on the home page");
      expect(first.textContent).not.toMatch(/\d|four|six/i);
    });

    it("opens from its button and closes on Escape with focus back on the button", async () => {
      const element = render();
      const { button, menu } = parts(element);
      button.click();
      await flush();
      expect(button.getAttribute("aria-expanded")).toBe("true");
      expect(menu.hidden).toBe(false);
      pressEscape(element);
      await flush();
      expect(button.getAttribute("aria-expanded")).toBe("false");
      expect(menu.hidden).toBe(true);
      expect(element.shadowRoot.activeElement).toBe(button);
    });

    it("closes the How it's built menu when it opens, and the other way round", async () => {
      const element = render();
      const { button, built, menu, builtMenu } = parts(element);
      built.click();
      await flush();
      expect(builtMenu.hidden).toBe(false);
      button.click();
      await flush();
      expect(menu.hidden).toBe(false);
      expect(builtMenu.hidden).toBe(true);
      built.click();
      await flush();
      expect(builtMenu.hidden).toBe(false);
      expect(menu.hidden).toBe(true);
    });

    it("closes when the visitor clicks outside it and after a case is chosen", async () => {
      const element = render();
      const { button, menu } = parts(element);
      button.click();
      await flush();
      document.body.click();
      await flush();
      expect(menu.hidden).toBe(true);
      button.click();
      await flush();
      const link = element.shadowRoot.querySelector(".work-link");
      link.addEventListener("click", (event) => event.preventDefault());
      link.click();
      await flush();
      expect(menu.hidden).toBe(true);
    });

    it("marks the case page on screen as the current page", () => {
      goTo("/portfolio/delivery");
      const element = render();
      const current = element.shadowRoot.querySelectorAll(
        '.work-menu [aria-current="page"]'
      );
      expect(current).toHaveLength(1);
      expect(current[0].dataset.key).toBe("work-delivery");
    });
  });

  describe("GlassOps in the Pillars menu", () => {
    it("puts the GlassOps story right after the five pillars, linking /glassops", () => {
      const element = render();
      expect(GLASSOPS_URL).toBe("glassops");
      const link = element.shadowRoot.querySelector(
        '.pillar-menu a[data-key="glassops"]'
      );
      expect(link).not.toBeNull();
      expect(link.querySelector(".pillar-label").textContent).toBe("GlassOps");
      expect(link.querySelector(".pillar-sas").textContent).toBe(
        "Delivery, the release tool this site deploys with"
      );
      expect(link.getAttribute("href")).toBe("/portfolio/glassops");
      const items = element.shadowRoot.querySelectorAll(".pillar-menu > li");
      expect(items).toHaveLength(8);
      expect(items[6].contains(link)).toBe(true);
      expect(items[6].classList.contains("built-item")).toBe(true);
      expect(link.getAttribute("aria-current")).toBeNull();
    });

    it("marks GlassOps as the current page on /glassops", () => {
      goTo("/portfolio/glassops");
      const element = render();
      const current = element.shadowRoot.querySelectorAll(
        '.pillar-menu [aria-current="page"]'
      );
      expect(current).toHaveLength(1);
      expect(current[0].dataset.key).toBe("glassops");
    });
  });

  describe("Docs in the top bar", () => {
    function docsLink(element) {
      return element.shadowRoot.querySelector(
        '.nav-list > .nav-item > a.nav-link[data-key="docs"]'
      );
    }

    it("puts Docs right after the How it's built menu, linking /docs", () => {
      const element = render();
      expect(DOCS_URL).toBe("docs");
      const link = docsLink(element);
      expect(link).not.toBeNull();
      expect(link.textContent).toBe("Docs");
      expect(link.getAttribute("href")).toBe("/portfolio/docs");
      const menu = element.shadowRoot.querySelector(".nav-item.pillars");
      expect(menu.nextElementSibling.contains(link)).toBe(true);
      expect(link.getAttribute("aria-current")).toBeNull();
    });

    it("is no longer an item in the How it's built menu", () => {
      const element = render();
      expect(
        element.shadowRoot.querySelector('.pillar-menu [data-key="docs"]')
      ).toBeNull();
    });

    it("marks Docs as the current page on /docs, with a document chosen", () => {
      goTo("/portfolio/docs?doc=sas");
      const element = render();
      const current = element.shadowRoot.querySelectorAll(
        '[aria-current="page"]'
      );
      expect(current).toHaveLength(1);
      expect(current[0].dataset.key).toBe("docs");
    });

    it("closes the phone menu when Docs is followed", async () => {
      const element = render();
      element.shadowRoot.querySelector(".menu-toggle").click();
      await flush();
      docsLink(element).click();
      await flush();
      expect(
        element.shadowRoot
          .querySelector(".menu-toggle")
          .getAttribute("aria-expanded")
      ).toBe("false");
    });

    it("stays in the top bar whatever the testimonial count", async () => {
      const none = await renderApproved(0);
      expect(navLabels(none)).toContain("Docs");
      const three = await renderApproved(3);
      expect(navLabels(three)).toContain("Docs");
    });
  });

  describe("scroll reveal", () => {
    const realObserver = window.IntersectionObserver;
    let observed;

    class FakeObserver {
      observe(target) {
        observed.push(target);
      }

      unobserve() {}

      disconnect() {}
    }

    function setMotion(reduced) {
      window.matchMedia = jest.fn().mockImplementation((query) => ({
        matches: reduced && query === "(prefers-reduced-motion: reduce)",
        media: query,
        addEventListener: jest.fn(),
        removeEventListener: jest.fn()
      }));
    }

    /** A page section with a component on the first screen and one below it. */
    function page() {
      const section = document.createElement("div");
      const hero = document.createElement("c-hero-banner");
      const grid = document.createElement("c-case-study-grid");
      hero.getBoundingClientRect = () => ({ top: 80, height: 500 });
      grid.getBoundingClientRect = () => ({ top: 2000, height: 600 });
      section.append(hero, grid);
      return { section, hero, grid };
    }

    beforeEach(() => {
      observed = [];
      window.IntersectionObserver = FakeObserver;
      Object.defineProperty(window, "innerHeight", {
        value: 900,
        configurable: true
      });
      jest.useFakeTimers();
    });

    afterEach(() => {
      window.IntersectionObserver = realObserver;
      jest.useRealTimers();
    });

    it("hides only the components below the first screen, once they are in place", async () => {
      setMotion(false);
      const { section, hero, grid } = page();
      render([section]);
      await flush();
      jest.advanceTimersByTime(REVEAL_WAIT_MS);
      expect(hero.style.opacity).toBe("");
      expect(grid.style.opacity).toBe("0");
      expect(observed).toEqual([grid]);
    });

    it("reveals a component that arrives after the first ones, judged where it lands", async () => {
      setMotion(false);
      const { section, hero } = page();
      section.querySelector("c-case-study-grid").remove();
      const element = createElement("c-portfolio-theme-layout", {
        is: PortfolioThemeLayout
      });
      element.appendChild(section);
      document.body.appendChild(element);
      element.shadowRoot.querySelector(
        ".region-content slot"
      ).assignedElements = () => [section];
      await flush();
      jest.advanceTimersByTime(REVEAL_WAIT_MS);
      expect(hero.style.opacity).toBe("");
      expect(observed).toEqual([]);
      const late = document.createElement("c-credentials-band");
      late.getBoundingClientRect = () => ({ top: 1500, height: 400 });
      section.appendChild(late);
      await flush();
      jest.advanceTimersByTime(0);
      expect(late.style.opacity).toBe("0");
      expect(observed).toEqual([late]);
    });

    it("gives up quietly when no component ever arrives", async () => {
      setMotion(false);
      render([]);
      await flush();
      jest.advanceTimersByTime(REVEAL_WAIT_MS * (REVEAL_WAIT_TRIES + 5));
      expect(observed).toEqual([]);
      expect(jest.getTimerCount()).toBe(0);
    });

    it("waits while the static site still builds the page out of sight", async () => {
      setMotion(false);
      const stage = document.createElement("div");
      stage.setAttribute("inert", "");
      document.body.appendChild(stage);
      const { section, grid } = page();
      const element = createElement("c-portfolio-theme-layout", {
        is: PortfolioThemeLayout
      });
      stage.appendChild(element);
      element.shadowRoot.querySelector(
        ".region-content slot"
      ).assignedElements = () => [section];
      await flush();
      jest.advanceTimersByTime(REVEAL_WAIT_MS * 3);
      expect(grid.style.opacity).toBe("");
      expect(observed).toEqual([]);
      stage.removeAttribute("inert");
      jest.advanceTimersByTime(REVEAL_WAIT_MS);
      expect(grid.style.opacity).toBe("0");
      expect(REVEAL_WAIT_TRIES).toBeGreaterThan(3);
    });

    it("hides nothing when motion is reduced", async () => {
      setMotion(true);
      const { section, grid } = page();
      render([section]);
      await flush();
      jest.advanceTimersByTime(REVEAL_WAIT_MS * 2);
      expect(grid.style.opacity).toBe("");
      expect(observed).toEqual([]);
      expect(jest.getTimerCount()).toBe(0);
    });

    it("shows every hidden component when the layout goes away", async () => {
      setMotion(false);
      const { section, grid } = page();
      const element = render([section]);
      await flush();
      jest.advanceTimersByTime(REVEAL_WAIT_MS);
      expect(grid.style.opacity).toBe("0");
      document.body.removeChild(element);
      expect(grid.style.opacity).toBe("");
    });
  });

  describe("motion", () => {
    const MOTION_KEY = "portfolio-motion";

    function mockSystemMotion(reduced) {
      const listeners = [];
      window.matchMedia = jest.fn().mockImplementation((query) => ({
        matches: reduced && query === "(prefers-reduced-motion: reduce)",
        media: query,
        addEventListener: (type, fn) => listeners.push(fn),
        removeEventListener: jest.fn()
      }));
      return listeners;
    }

    function actionClasses(element) {
      return Array.from(
        element.shadowRoot.querySelector(".site-actions").children
      ).map((node) => node.getAttribute("class"));
    }

    it("has no motion button in the header, only the divider before the arrow, and the theme button sits between Back to top and the menu button", () => {
      const element = render();
      expect(element.shadowRoot.querySelector(".motion-toggle")).toBeNull();
      expect(
        element.shadowRoot.querySelector('[aria-label="Reduce motion"]')
      ).toBeNull();
      expect(actionClasses(element)).toEqual([
        "nav-divider",
        "icon-button back-to-top",
        "icon-button theme-toggle",
        "icon-button menu-toggle"
      ]);
      const theme = element.shadowRoot.querySelector(".theme-toggle");
      expect(theme.tagName).toBe("BUTTON");
      expect(theme.getAttribute("type")).toBe("button");
      expect(theme.getAttribute("aria-label")).toBe("Dark theme");
      expect(theme.getAttribute("aria-pressed")).toBe("false");
      expect(theme.getAttribute("title")).toBe("Switch to dark theme");
      expect(theme.nextElementSibling).toBe(
        element.shadowRoot.querySelector(".menu-toggle")
      );
      expect(
        element.shadowRoot.querySelectorAll(".site-actions button")
      ).toHaveLength(3);
      expect(element.shadowRoot.querySelector(".divider")).toBeNull();
    });

    it("has no motion button in the open phone menu, and the theme button still works there", async () => {
      const element = render();
      element.shadowRoot.querySelector(".menu-toggle").click();
      await flush();
      expect(
        element.shadowRoot
          .querySelector(".menu-toggle")
          .getAttribute("aria-expanded")
      ).toBe("true");
      expect(element.shadowRoot.querySelector(".motion-toggle")).toBeNull();
      expect(actionClasses(element)).toEqual([
        "nav-divider",
        "icon-button back-to-top",
        "icon-button theme-toggle",
        "icon-button menu-toggle"
      ]);
      element.shadowRoot.querySelector(".theme-toggle").click();
      await flush();
      expect(element.getAttribute("data-theme")).toBe("dark");
      expect(trackEvent).toHaveBeenCalledWith("theme_changed", {
        theme: "dark"
      });
    });

    it("follows a full motion system setting on the host only", () => {
      mockSystemMotion(false);
      const element = render();
      expect(element.getAttribute("data-motion")).toBe("full");
      expect(document.documentElement.hasAttribute("data-motion")).toBe(false);
    });

    it("follows a reduced motion system setting", () => {
      mockSystemMotion(true);
      const element = render();
      expect(element.getAttribute("data-motion")).toBe("reduce");
    });

    it("ignores a stored choice and removes it on load, leaving the theme choice", () => {
      mockSystemMotion(true);
      window.localStorage.setItem(MOTION_KEY, "full");
      window.localStorage.setItem(STORAGE_KEY, "dark");
      const element = render();
      expect(element.getAttribute("data-motion")).toBe("reduce");
      expect(window.localStorage.getItem(MOTION_KEY)).toBeNull();
      expect(window.localStorage.getItem(STORAGE_KEY)).toBe("dark");
      expect(document.documentElement.hasAttribute("data-motion")).toBe(false);
    });

    it("follows the system setting when it changes", async () => {
      const listeners = mockSystemMotion(false);
      const element = render();
      window.matchMedia.mockImplementation((query) => ({
        matches: query === "(prefers-reduced-motion: reduce)",
        media: query,
        addEventListener: jest.fn(),
        removeEventListener: jest.fn()
      }));
      listeners.forEach((fn) => fn({ matches: true }));
      await flush();
      expect(element.getAttribute("data-motion")).toBe("reduce");
    });

    it("never sends motion_toggled", async () => {
      mockSystemMotion(false);
      const element = render();
      element.shadowRoot.querySelector(".theme-toggle").click();
      element.shadowRoot.querySelector(".menu-toggle").click();
      await flush();
      const names = trackEvent.mock.calls.map((call) => call[0]);
      expect(names).toEqual(["theme_changed"]);
    });

    it("keeps working when localStorage throws on every call", () => {
      mockSystemMotion(true);
      Object.defineProperty(window, "localStorage", {
        configurable: true,
        value: {
          getItem: () => {
            throw new Error("SecurityError");
          },
          setItem: () => {
            throw new Error("QuotaExceededError");
          },
          removeItem: () => {
            throw new Error("SecurityError");
          }
        }
      });
      const element = render();
      expect(element.getAttribute("data-motion")).toBe("reduce");
    });

    it("stops listening for motion changes when removed", async () => {
      mockSystemMotion(false);
      const element = render();
      document.body.removeChild(element);
      document.dispatchEvent(
        new CustomEvent("portfolio-motion", {
          detail: { reduced: true }
        })
      );
      await flush();
      expect(element.getAttribute("data-motion")).toBe("full");
    });
  });

  describe("content lookup", () => {
    // A section sits inside a page component's shadow tree, and that component is in the
    // layout's content slot, as on the site.
    function section() {
      const page = document.createElement("div");
      const root = page.attachShadow({ mode: "open" });
      const grid = document.createElement("div");
      const gridRoot = grid.attachShadow({ mode: "open" });
      const target = document.createElement("section");
      target.id = "case-studies";
      gridRoot.appendChild(target);
      root.appendChild(grid);
      return { page, target };
    }

    it("finds the section through nested open shadow roots, by id or a suffixed id", () => {
      const { page, target } = section();
      expect(findInContent([page], idSelector("case-studies"))).toBe(target);
      expect(findInContent([page], idSelector("missing"))).toBeNull();
      target.id = "case-studies-12";
      expect(findInContent([page], idSelector("case-studies"))).toBe(target);
      expect(findInContent([target], "section")).toBe(target);
      expect(findInContent(null, "section")).toBeNull();
    });
  });

  describe("Home on the home page", () => {
    beforeEach(() => {
      window.scrollTo = jest.fn();
      window.scrollY = 600;
      goTo("/portfolio/");
    });

    function homeLink(element) {
      return element.shadowRoot.querySelector('.nav-link[data-key="home"]');
    }

    it("stays on the page, scrolls to the top and moves focus to the page content", async () => {
      const element = render();
      const main = element.shadowRoot.querySelector(".region-content");
      main.focus = jest.fn();
      const click = new MouseEvent("click", {
        bubbles: true,
        cancelable: true
      });
      homeLink(element).dispatchEvent(click);
      await flush();
      expect(click.defaultPrevented).toBe(true);
      expect(window.scrollTo).toHaveBeenCalledWith({
        top: 0,
        left: 0,
        behavior: "smooth"
      });
      expect(main.focus).toHaveBeenCalledWith({ preventScroll: true });
      expect(trackEvent).not.toHaveBeenCalled();
    });

    it("jumps without animation when reduced motion is asked for", async () => {
      window.matchMedia = jest.fn().mockImplementation((query) => ({
        matches: query === "(prefers-reduced-motion: reduce)",
        media: query,
        addEventListener: jest.fn(),
        removeEventListener: jest.fn()
      }));
      const element = render();
      homeLink(element).click();
      await flush();
      expect(window.scrollTo).toHaveBeenCalledWith(
        expect.objectContaining({ top: 0, behavior: "auto" })
      );
    });

    it("does not scroll to the case studies even when the page has them", async () => {
      const target = document.createElement("section");
      target.id = "case-studies";
      target.revealHeading = jest.fn();
      const page = document.createElement("div");
      page.attachShadow({ mode: "open" }).appendChild(target);
      const element = render([page]);
      homeLink(element).click();
      await flush();
      expect(target.revealHeading).not.toHaveBeenCalled();
      expect(window.scrollTo).toHaveBeenCalledWith(
        expect.objectContaining({ top: 0 })
      );
    });

    it("is a plain link to the home page from another page", async () => {
      goTo("/portfolio/resume");
      const element = render();
      const home = homeLink(element);
      home.addEventListener("click", (event) => {
        // jsdom does not navigate. Record whether the layout stopped the link first.
        home.dataset.prevented = String(event.defaultPrevented);
        event.preventDefault();
      });
      home.click();
      await flush();
      expect(home.dataset.prevented).toBe("false");
      expect(window.scrollTo).not.toHaveBeenCalled();
    });

    it("closes the phone menu when followed", async () => {
      const element = render();
      const menu = element.shadowRoot.querySelector(".menu-toggle");
      menu.click();
      await flush();
      homeLink(element).click();
      await flush();
      expect(menu.getAttribute("aria-expanded")).toBe("false");
    });
  });

  describe("theme crossfade", () => {
    afterEach(() => {
      delete document.startViewTransition;
      delete document.getAnimations;
    });

    it("crossfades the change for 200 ms where the browser has view transitions", async () => {
      const timing = jest.fn();
      const other = jest.fn();
      document.getAnimations = () => [
        {
          effect: {
            pseudoElement: "::view-transition-new(root)",
            updateTiming: timing
          }
        },
        { effect: { pseudoElement: null, updateTiming: other } }
      ];
      document.startViewTransition = jest.fn((change) => {
        change();
        return { ready: Promise.resolve() };
      });
      const element = render();
      element.shadowRoot.querySelector(".theme-toggle").click();
      await flush();
      await flush();
      expect(document.startViewTransition).toHaveBeenCalledTimes(1);
      expect(element.getAttribute("data-theme")).toBe("dark");
      expect(THEME_FADE_MS).toBe(200);
      expect(timing).toHaveBeenCalledWith({ duration: 200 });
      expect(other).not.toHaveBeenCalled();
      expect(trackEvent).toHaveBeenCalledWith("theme_changed", {
        theme: "dark"
      });
    });

    it("changes the theme at once when motion is reduced", () => {
      window.matchMedia = jest.fn().mockImplementation((query) => ({
        matches: query === "(prefers-reduced-motion: reduce)",
        media: query,
        addEventListener: jest.fn(),
        removeEventListener: jest.fn()
      }));
      document.startViewTransition = jest.fn();
      const element = render();
      element.shadowRoot.querySelector(".theme-toggle").click();
      expect(document.startViewTransition).not.toHaveBeenCalled();
      expect(element.getAttribute("data-theme")).toBe("dark");
    });

    it("still changes the theme when the transition throws or is skipped", async () => {
      document.startViewTransition = jest.fn(() => {
        throw new Error("InvalidStateError");
      });
      const element = render();
      element.shadowRoot.querySelector(".theme-toggle").click();
      expect(element.getAttribute("data-theme")).toBe("dark");

      document.startViewTransition = jest.fn((change) => {
        change();
        return { ready: Promise.reject(new Error("AbortError")) };
      });
      element.shadowRoot.querySelector(".theme-toggle").click();
      await flush();
      expect(element.getAttribute("data-theme")).toBe("light");
    });
  });

  describe("Back to top in the header", () => {
    let frames;
    let hero;

    function scrollTo(y, height = 800) {
      window.innerHeight = height;
      window.scrollY = y;
      window.dispatchEvent(new CustomEvent("scroll"));
      frames.splice(0).forEach((callback) => callback());
      return flush();
    }

    function button(element) {
      return element.shadowRoot.querySelector('[data-id="back-to-top"]');
    }

    function shown(element) {
      return button(element).classList.contains("back-to-top_shown");
    }

    // A stand in for the home hero in the content slot, its bottom edge heroBottom px down
    // the page.
    function heroAt(heroBottom) {
      hero = document.createElement(HERO_SELECTOR);
      hero.getBoundingClientRect = () => ({
        bottom: heroBottom - (window.scrollY || 0)
      });
      // Connected, as the hero is on the site, so the layout keeps the one it found.
      document.body.appendChild(hero);
      return hero;
    }

    beforeEach(() => {
      frames = [];
      hero = null;
      window.requestAnimationFrame = jest.fn((callback) => {
        frames.push(callback);
        return frames.length;
      });
      window.scrollTo = jest.fn();
      mockSystemTheme(false);
    });

    afterEach(() => {
      delete window.requestAnimationFrame;
      window.scrollY = 0;
    });

    it("sits in the header actions, before the theme toggle, with a real label", () => {
      const element = render();
      const control = button(element);
      expect(control.tagName).toBe("BUTTON");
      expect(control.getAttribute("type")).toBe("button");
      expect(control.getAttribute("aria-label")).toBe("Back to top");
      expect(control.getAttribute("title")).toBe("Back to top");
      expect(control.closest(".site-actions")).not.toBeNull();
      expect(control.nextElementSibling).toBe(
        element.shadowRoot.querySelector(".theme-toggle")
      );
      expect(
        element.shadowRoot.querySelector('[data-id="floating-back-to-top"]')
      ).toBeNull();
    });

    it("keeps the header order: brand, links, divider, arrow, theme toggle, menu button", () => {
      const element = render();
      const root = element.shadowRoot;
      const bar = root.querySelector(".site-header__bar");
      const brand = root.querySelector(".site-brand");
      const nav = root.querySelector(".site-nav");
      const divider = root.querySelector('[data-id="nav-divider"]');
      const theme = root.querySelector(".theme-toggle");
      const menu = root.querySelector(".menu-toggle");
      expect(divider).not.toBeNull();
      expect([...bar.children]).toEqual([
        brand,
        nav,
        root.querySelector(".site-actions")
      ]);
      expect([...divider.parentElement.children]).toEqual([
        divider,
        button(element),
        theme,
        menu
      ]);
    });

    it("draws the divider as decoration that assistive technology skips", () => {
      const element = render();
      const divider = element.shadowRoot.querySelector(
        '[data-id="nav-divider"]'
      );
      expect(divider.tagName).toBe("SPAN");
      expect(divider.getAttribute("aria-hidden")).toBe("true");
      expect(divider.textContent).toBe("");
      expect(divider.hasAttribute("tabindex")).toBe(false);
    });

    it("marks the bar while the arrow shows, so the links slide back beside it", async () => {
      const element = render();
      const bar = element.shadowRoot.querySelector(".site-header__bar");
      expect(bar.classList.contains("site-header__bar_arrow-shown")).toBe(
        false
      );
      await scrollTo(800, 800);
      expect(shown(element)).toBe(true);
      expect(bar.classList.contains("site-header__bar_arrow-shown")).toBe(true);
      await scrollTo(0, 800);
      expect(bar.classList.contains("site-header__bar_arrow-shown")).toBe(
        false
      );
    });

    it("is hidden, out of the tab order and the accessibility tree, at the top", () => {
      const element = render();
      expect(shown(element)).toBe(false);
      expect(button(element).getAttribute("aria-hidden")).toBe("true");
      expect(button(element).getAttribute("tabindex")).toBe("-1");
    });

    it("appears after one screen height on a page with no hero", async () => {
      expect(BACK_TO_TOP_SCREENS).toBe(1);
      const element = render();
      await scrollTo(799, 800);
      expect(shown(element)).toBe(false);
      await scrollTo(800, 800);
      expect(shown(element)).toBe(true);
      expect(button(element).getAttribute("aria-hidden")).toBeNull();
      expect(button(element).getAttribute("tabindex")).toBe("0");
    });

    it("follows the screen height on a phone", async () => {
      const element = render();
      await scrollTo(843, 844);
      expect(shown(element)).toBe(false);
      await scrollTo(844, 844);
      expect(shown(element)).toBe(true);
    });

    it("appears once the page has scrolled past the hero, under the header", async () => {
      goTo("/portfolio/");
      const element = render([heroAt(1400)]);
      element.shadowRoot.querySelector(".site-header").getBoundingClientRect =
        () => ({ height: 60 });
      await scrollTo(1339, 800);
      expect(shown(element)).toBe(false);
      await scrollTo(1340, 800);
      expect(shown(element)).toBe(true);
    });

    it("uses one screen height when the hero is shorter than the header", async () => {
      const element = render([heroAt(40)]);
      element.shadowRoot.querySelector(".site-header").getBoundingClientRect =
        () => ({ height: 60 });
      await scrollTo(799, 800);
      expect(shown(element)).toBe(false);
      await scrollTo(800, 800);
      expect(shown(element)).toBe(true);
    });

    it("looks for a missing hero at most once a second, and again on a new route", async () => {
      expect(HERO_LOOKUP_MS).toBe(1000);
      let now = 5000;
      const clock = jest.spyOn(Date, "now").mockImplementation(() => now);
      const content = [];
      const element = render(content);
      const slot = element.shadowRoot.querySelector(".region-content slot");
      const assigned = jest.fn(() => content);
      slot.assignedElements = assigned;

      await scrollTo(100, 800);
      await scrollTo(200, 800);
      expect(assigned).toHaveBeenCalledTimes(1);

      // The hero renders later. It is found on the next look, a second on.
      content.push(heroAt(1400));
      now += 1000;
      await scrollTo(900, 800);
      expect(assigned).toHaveBeenCalledTimes(2);
      expect(shown(element)).toBe(false);

      // Found and connected, it is kept with no new look.
      await scrollTo(1500, 800);
      expect(assigned).toHaveBeenCalledTimes(2);
      expect(shown(element)).toBe(true);
      clock.mockRestore();
    });

    it("stays hidden when the viewport has no height", async () => {
      const element = render();
      await scrollTo(3000, 0);
      expect(shown(element)).toBe(false);
    });

    it("keeps its place in the header whether shown or not", async () => {
      const element = render();
      const before = button(element);
      await scrollTo(3000);
      expect(button(element)).toBe(before);
      await scrollTo(0);
      expect(button(element)).toBe(before);
    });

    it("sends back_to_top_used with no parameters when pressed", async () => {
      const element = render();
      await scrollTo(3000);
      button(element).click();
      await flush();
      expect(trackEvent).toHaveBeenCalledWith("back_to_top_used");
      expect(trackEvent.mock.calls.at(-1)).toHaveLength(1);
    });

    it("takes the footer's Back to top the same way as the arrow: smooth scroll, focus on the content, one event", async () => {
      window.scrollTo = jest.fn();
      const element = render();
      const main = element.shadowRoot.querySelector(".region-content");
      main.focus = jest.fn();
      const slot = element.shadowRoot.querySelector(".region-footer slot");
      slot.dispatchEvent(
        new CustomEvent("backtotop", { bubbles: true, composed: true })
      );
      await flush();
      expect(window.scrollTo).toHaveBeenCalledTimes(1);
      expect(window.scrollTo).toHaveBeenCalledWith({
        top: 0,
        left: 0,
        behavior: "smooth"
      });
      expect(main.focus).toHaveBeenCalledWith({ preventScroll: true });
      expect(
        trackEvent.mock.calls.filter(([name]) => name === "back_to_top_used")
      ).toHaveLength(1);
    });

    it("stays while it has focus, even when the page scrolls back up", async () => {
      const element = render();
      await scrollTo(3000);
      button(element).focus();
      await scrollTo(40);
      expect(shown(element)).toBe(true);

      button(element).blur();
      await flush();
      expect(shown(element)).toBe(false);
    });

    it("scrolls smoothly to the top and moves focus to the main content", async () => {
      const element = render();
      await scrollTo(3000);
      button(element).click();
      await flush();

      expect(window.scrollTo).toHaveBeenCalledWith({
        top: 0,
        left: 0,
        behavior: "smooth"
      });
      const main = element.shadowRoot.querySelector('[data-id="main-content"]');
      expect(main.getAttribute("tabindex")).toBe("-1");
      expect(element.shadowRoot.activeElement).toBe(main);
      expect(shown(element)).toBe(false);
    });

    it("jumps without animation when reduced motion is asked for", async () => {
      window.matchMedia = jest.fn().mockImplementation((query) => ({
        matches: query === "(prefers-reduced-motion: reduce)",
        media: query,
        addEventListener: jest.fn(),
        removeEventListener: jest.fn()
      }));
      const element = render();
      await scrollTo(3000);
      button(element).click();

      expect(window.scrollTo).toHaveBeenCalledWith({
        top: 0,
        left: 0,
        behavior: "auto"
      });
    });

    it("scrolls smoothly when a stored reduce is left from an earlier version", async () => {
      window.localStorage.setItem("portfolio-motion", "reduce");
      const element = render();
      await scrollTo(3000);
      button(element).click();
      expect(window.scrollTo).toHaveBeenCalledWith({
        top: 0,
        left: 0,
        behavior: "smooth"
      });
    });

    it("jumps without animation on a reduced system even with a stored full", async () => {
      window.matchMedia = jest.fn().mockImplementation((query) => ({
        matches: query === "(prefers-reduced-motion: reduce)",
        media: query,
        addEventListener: jest.fn(),
        removeEventListener: jest.fn()
      }));
      window.localStorage.setItem("portfolio-motion", "full");
      const element = render();
      await scrollTo(3000);
      button(element).click();
      expect(window.scrollTo).toHaveBeenCalledWith({
        top: 0,
        left: 0,
        behavior: "auto"
      });
    });

    it("no longer listens for the API reference, which it never overlaps now", () => {
      const add = jest.spyOn(document, "addEventListener");
      render();
      const types = add.mock.calls.map((call) => call[0]);
      expect(types).not.toContain("portfolio-reference");
    });

    it("stops listening to scroll when removed", () => {
      const remove = jest.spyOn(window, "removeEventListener");
      const element = render();
      document.body.removeChild(element);
      expect(remove).toHaveBeenCalledWith("scroll", expect.any(Function));
      remove.mockRestore();
    });
  });

  describe("header shadow", () => {
    let frames;

    beforeEach(() => {
      frames = [];
      window.requestAnimationFrame = jest.fn((callback) => {
        frames.push(callback);
        return frames.length;
      });
    });

    afterEach(() => {
      delete window.requestAnimationFrame;
      window.scrollY = 0;
    });

    it("shows once content scrolls under the header and goes at the top", async () => {
      const element = render();
      const header = element.shadowRoot.querySelector("header");
      expect(header.className).toBe("site-header");

      window.innerHeight = 800;
      window.scrollY = 1;
      window.dispatchEvent(new CustomEvent("scroll"));
      frames.splice(0).forEach((callback) => callback());
      await flush();
      expect(header.classList.contains("site-header_raised")).toBe(true);

      window.scrollY = 0;
      window.dispatchEvent(new CustomEvent("scroll"));
      frames.splice(0).forEach((callback) => callback());
      await flush();
      expect(header.classList.contains("site-header_raised")).toBe(false);
    });

    it("reads the scroll once per frame", () => {
      render();
      window.dispatchEvent(new CustomEvent("scroll"));
      window.dispatchEvent(new CustomEvent("scroll"));
      window.dispatchEvent(new CustomEvent("resize"));
      expect(window.requestAnimationFrame).toHaveBeenCalledTimes(1);
    });
  });
  describe("the tour", () => {
    afterEach(() => {
      window.sessionStorage.clear();
      jest.useRealTimers();
    });

    function tourRow(element) {
      return element.shadowRoot.querySelector('.tour-start[data-key="tour"]');
    }

    function bar(element) {
      return element.shadowRoot.querySelector("c-tour-bar");
    }

    function pageWithHeading(text) {
      const page = document.createElement("div");
      const heading = document.createElement("h1");
      heading.textContent = text;
      page.appendChild(heading);
      document.body.appendChild(page);
      return { page, heading };
    }

    it("opens the How it's built menu with a tour row to the first stop, before the pillars", () => {
      const element = render();
      const row = tourRow(element);
      expect(row.getAttribute("href")).toBe("/portfolio/business-architecture");
      expect(row.querySelector(".pillar-label").textContent).toBe(
        "Take the 10 minute tour"
      );
      expect(row.querySelector(".pillar-sas").textContent).toBe(
        "Six stops, with one task on each"
      );
      const items = element.shadowRoot.querySelectorAll(".pillar-menu > li");
      expect(items[0].contains(row)).toBe(true);
      expect(items[0].classList.contains("tour-item")).toBe(true);
      expect(items[1].querySelector(".pillar-link").dataset.key).toBe(
        "business-architecture"
      );
    });

    it("starts the tour from the menu row, closes the menus and lets the link go", async () => {
      const element = render();
      element.shadowRoot.querySelector(".pillars-toggle").click();
      await flush();
      const event = new MouseEvent("click", {
        bubbles: true,
        cancelable: true
      });
      tourRow(element).dispatchEvent(event);
      await flush();
      expect(window.sessionStorage.getItem("portfolio-tour")).toBe("1");
      expect(event.defaultPrevented).toBe(false);
      expect(element.shadowRoot.querySelector(".pillar-menu").hidden).toBe(
        true
      );
    });

    it("places the tour bar right after the header and before the page content", () => {
      goTo("/portfolio/api-lab");
      const element = render();
      const tourBar = bar(element);
      const header = element.shadowRoot.querySelector(".site-header");
      const content = element.shadowRoot.querySelector(".region-content");
      expect(tourBar).not.toBeNull();
      expect(header.nextElementSibling).toBe(tourBar);
      expect(tourBar.nextElementSibling).toBe(content);
      expect(tourBar.routeUrl).toBe("api-lab");
    });

    it("passes the height the pinned bar reports to the stylesheet, and drops it at 0", async () => {
      const element = render();
      const wrapper = element.shadowRoot.querySelector(
        ".portfolio-layout-wrapper"
      );
      bar(element).dispatchEvent(
        new CustomEvent("tourspace", { detail: { height: 120 } })
      );
      await flush();
      expect(wrapper.style.getPropertyValue("--pf-tour-space")).toBe("120px");
      bar(element).dispatchEvent(
        new CustomEvent("tourspace", { detail: { height: 0 } })
      );
      await flush();
      expect(wrapper.style.getPropertyValue("--pf-tour-space")).toBe("");
    });

    it("publishes the open bar's height under the header on a wide screen, for the scroll padding", async () => {
      const element = render();
      bar(element).dispatchEvent(
        new CustomEvent("tourspace", {
          detail: { height: 0, bar: 74, phone: false }
        })
      );
      await flush();
      const root = document.documentElement.style;
      expect(root.getPropertyValue("--pf-tour-top")).toBe("74px");
      expect(root.getPropertyValue("--pf-tour-bottom")).toBe("0px");
    });

    it("publishes the open bar's height at the bottom on a phone, and clears both when it closes", async () => {
      const element = render();
      bar(element).dispatchEvent(
        new CustomEvent("tourspace", {
          detail: { height: 96, bar: 96, phone: true }
        })
      );
      await flush();
      const root = document.documentElement.style;
      expect(root.getPropertyValue("--pf-tour-top")).toBe("0px");
      expect(root.getPropertyValue("--pf-tour-bottom")).toBe("96px");
      bar(element).dispatchEvent(
        new CustomEvent("tourspace", {
          detail: { height: 0, bar: 0, phone: true }
        })
      );
      await flush();
      expect(root.getPropertyValue("--pf-tour-bottom")).toBe("0px");
    });

    it("sticks the bar under the header on a wide screen, at the header's height", async () => {
      const element = render();
      const header = element.shadowRoot.querySelector(".site-header");
      header.getBoundingClientRect = () => ({ height: 61.2 });
      bar(element).dispatchEvent(
        new CustomEvent("tourspace", { detail: { height: 0 } })
      );
      await flush();
      expect(bar(element).style.top).toBe("61px");
    });

    it("moves focus to the new page's heading once it shows, and clears the tabindex it added", async () => {
      jest.useFakeTimers();
      const old = pageWithHeading("Home");
      const content = [old.page];
      const element = render(content);
      bar(element).dispatchEvent(new CustomEvent("tournavigate"));
      goTo("/portfolio/business-architecture");
      window.dispatchEvent(new PopStateEvent("popstate"));
      element.shadowRoot.querySelector(
        ".region-content slot"
      ).assignedElements = () => content;
      bar(element).dispatchEvent(new CustomEvent("tourarrive"));
      // The old heading is still on screen, so nothing moves yet.
      expect(document.activeElement).not.toBe(old.heading);
      content.splice(0, 1);
      old.page.remove();
      const next = pageWithHeading("Business Architecture");
      content.push(next.page);
      jest.advanceTimersByTime(100);
      expect(document.activeElement).toBe(next.heading);
      expect(next.heading.getAttribute("tabindex")).toBe("-1");
      next.heading.blur();
      expect(next.heading.hasAttribute("tabindex")).toBe(false);
    });

    it("focuses the heading on screen when the tour starts on the page it opens on", () => {
      goTo("/portfolio/business-architecture");
      const here = pageWithHeading("Business Architecture");
      const element = render([here.page]);
      bar(element).dispatchEvent(new CustomEvent("tournavigate"));
      bar(element).dispatchEvent(new CustomEvent("tourarrive"));
      expect(document.activeElement).toBe(here.heading);
    });

    it("keeps a heading's own tabindex", () => {
      goTo("/portfolio/business-architecture");
      const here = pageWithHeading("Business Architecture");
      here.heading.setAttribute("tabindex", "-1");
      const element = render([here.page]);
      bar(element).dispatchEvent(new CustomEvent("tournavigate"));
      bar(element).dispatchEvent(new CustomEvent("tourarrive"));
      here.heading.blur();
      expect(here.heading.getAttribute("tabindex")).toBe("-1");
    });

    it("focuses the page content when no new heading shows in time", () => {
      jest.useFakeTimers();
      const element = render([]);
      bar(element).dispatchEvent(new CustomEvent("tournavigate"));
      goTo("/portfolio/api-lab");
      window.dispatchEvent(new PopStateEvent("popstate"));
      bar(element).dispatchEvent(new CustomEvent("tourarrive"));
      jest.advanceTimersByTime(TOUR_HEADING_WAIT_MS + TOUR_HEADING_POLL_MS);
      expect(element.shadowRoot.activeElement).toBe(
        element.shadowRoot.querySelector(".region-content")
      );
    });

    it("focuses the page content when the tour ends, so focus never drops with the bar", () => {
      const element = render();
      bar(element).dispatchEvent(new CustomEvent("tourleave"));
      expect(element.shadowRoot.activeElement).toBe(
        element.shadowRoot.querySelector(".region-content")
      );
    });

    it("stops waiting for a heading when it leaves the page", () => {
      jest.useFakeTimers();
      const element = render([]);
      bar(element).dispatchEvent(new CustomEvent("tournavigate"));
      goTo("/portfolio/api-lab");
      window.dispatchEvent(new PopStateEvent("popstate"));
      bar(element).dispatchEvent(new CustomEvent("tourarrive"));
      document.body.removeChild(element);
      expect(jest.getTimerCount()).toBe(0);
    });
  });

  describe("main landmark and skip link", () => {
    it("renders one main element holding the content slot", () => {
      const element = render();
      const mains = element.shadowRoot.querySelectorAll("main");
      expect(mains).toHaveLength(1);
      expect(mains[0].getAttribute("data-id")).toBe("main-content");
      expect(mains[0].getAttribute("tabindex")).toBe("-1");
      expect(mains[0].querySelector("slot")).not.toBeNull();
    });

    it("puts the skip link before everything else that takes focus", () => {
      const element = render();
      const focusable = element.shadowRoot.querySelectorAll(
        "a[href], button, [tabindex]:not([tabindex='-1'])"
      );
      expect(focusable[0].classList.contains("skip-link")).toBe(true);
      expect(focusable[0].textContent.trim()).toBe("Skip to content");
      expect(
        element.shadowRoot.querySelector("header").contains(focusable[0])
      ).toBe(false);
    });

    it("puts the skip link target id on the host, where the audit tools look", () => {
      const element = render();
      expect(element.getAttribute("id")).toBe("main-content");
      const link = element.shadowRoot.querySelector(".skip-link");
      expect(link.getAttribute("href")).toMatch(/#main-content$/);
    });

    it("moves focus to the main region when the skip link is activated", async () => {
      const element = render();
      const link = element.shadowRoot.querySelector(".skip-link");
      const event = new MouseEvent("click", {
        bubbles: true,
        cancelable: true
      });
      link.dispatchEvent(event);
      await flush();
      expect(event.defaultPrevented).toBe(true);
      expect(element.shadowRoot.activeElement).toBe(
        element.shadowRoot.querySelector("main")
      );
    });
  });
});
