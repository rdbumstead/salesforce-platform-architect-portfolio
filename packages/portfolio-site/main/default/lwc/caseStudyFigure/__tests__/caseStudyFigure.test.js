/**
 * @description       : Unit tests for caseStudyFigure LWC: the three picture keys render a lazy,
 *                      sized picture with the figure's label as alt text, the site-org key draws
 *                      its inline SVG, isPrivateFigure marks the two client works and no other
 *                      key, the light or dark file follows data-theme or the system setting
 *                      and changes live, an unknown or blank key draws nothing and hides the
 *                      host, and the markup holds no literal colour.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @Created           : 11/20/2026
 **/
import { createElement } from "@lwc/engine-dom";
import { readFileSync } from "fs";
import { join } from "path";
import CaseStudyFigure, {
  FIGURES,
  isPrivateFigure,
  isDarkTheme
} from "c/caseStudyFigure";

jest.mock(
  "@salesforce/resourceUrl/Case_Study_Images",
  () => ({ __esModule: true, default: "/resource/Case_Study_Images" }),
  { virtual: true }
);

const IMAGE_FILES = {
  "literacy-platform": "literacy-platform",
  "employer-hub": "employer-hub",
  glassops: "governed-deploy"
};

let systemDark = false;
let mediaListeners = [];

const mount = (key) => {
  const el = createElement("c-case-study-figure", { is: CaseStudyFigure });
  if (key !== undefined) el.figureKey = key;
  document.body.appendChild(el);
  return el;
};
const img = (el) => el.shadowRoot.querySelector("img.band");
const svg = (el) => el.shadowRoot.querySelector("svg.drawing");
const flush = () => Promise.resolve();

beforeEach(() => {
  systemDark = false;
  mediaListeners = [];
  window.matchMedia = jest.fn().mockImplementation((query) => ({
    get matches() {
      return systemDark;
    },
    media: query,
    addEventListener: (type, fn) => mediaListeners.push(fn),
    removeEventListener: (type, fn) => {
      mediaListeners = mediaListeners.filter((l) => l !== fn);
    }
  }));
  document.documentElement.removeAttribute("data-theme");
});

afterEach(() => {
  while (document.body.firstChild)
    document.body.removeChild(document.body.firstChild);
  document.documentElement.removeAttribute("data-theme");
});

describe("c-case-study-figure", () => {
  it.each(Object.keys(IMAGE_FILES))(
    "%s renders one band image with the figure label as alt text",
    (key) => {
      const el = mount(key);
      const picture = img(el);
      expect(picture).not.toBeNull();
      expect(picture.getAttribute("alt")).toBe(FIGURES[key].label);
      expect(picture.getAttribute("src")).toBe(
        `/resource/Case_Study_Images/${IMAGE_FILES[key]}-light.webp`
      );
      expect(svg(el)).toBeNull();
      expect(el.classList.contains("is-empty")).toBe(false);
    }
  );

  it.each(Object.keys(IMAGE_FILES))(
    "%s holds its space and loads lazily",
    (key) => {
      const picture = img(mount(key));
      expect(picture.getAttribute("width")).toBe("1200");
      expect(picture.getAttribute("height")).toBe("525");
      expect(picture.getAttribute("loading")).toBe("lazy");
      expect(picture.getAttribute("decoding")).toBe("async");
    }
  );

  it.each(Object.keys(IMAGE_FILES))(
    "%s loads at once when it is the large picture in a dialog",
    async (key) => {
      const el = mount(key);
      el.full = true;
      await flush();
      expect(img(el).getAttribute("loading")).toBe("eager");
      expect(img(el).getAttribute("width")).toBe("1200");
      expect(img(el).getAttribute("height")).toBe("525");
    }
  );

  it("draws the site-org key as a labelled inline drawing and no image", () => {
    const el = mount("site-org");
    const drawing = svg(el);
    expect(drawing).not.toBeNull();
    expect(drawing.getAttribute("role")).toBe("img");
    expect(drawing.getAttribute("aria-label")).toBe(FIGURES["site-org"].label);
    expect(drawing.getAttribute("viewBox")).toBe("0 0 640 280");
    expect(img(el)).toBeNull();
    const words = Array.from(drawing.querySelectorAll("text")).map(
      (t) => t.textContent
    );
    expect(words).toEqual(
      expect.arrayContaining([
        "GitHub Actions",
        "Salesforce org",
        "Cloudflare",
        "Visitor"
      ])
    );
    expect(
      Array.from(drawing.querySelectorAll("text.step")).map(
        (t) => t.textContent
      )
    ).toEqual(["1", "2", "3", "4", "5"]);
  });

  it("hides a decorative drawing and picture from assistive tech", async () => {
    const drawingHost = createElement("c-case-study-figure", {
      is: CaseStudyFigure
    });
    drawingHost.figureKey = "site-org";
    drawingHost.decorative = true;
    document.body.appendChild(drawingHost);
    await flush();
    const drawing = svg(drawingHost);
    expect(drawing.getAttribute("aria-hidden")).toBe("true");
    expect(drawing.hasAttribute("role")).toBe(false);
    expect(drawing.hasAttribute("aria-label")).toBe(false);

    const key = Object.keys(IMAGE_FILES)[0];
    const pictureHost = createElement("c-case-study-figure", {
      is: CaseStudyFigure
    });
    pictureHost.figureKey = key;
    pictureHost.decorative = true;
    document.body.appendChild(pictureHost);
    await flush();
    expect(img(pictureHost).getAttribute("alt")).toBe("");
  });

  it("describes the governed deploy record in the glassops label", () => {
    const label = FIGURES.glassops.label;
    ["Nov 21, 2026", "Success", "commit", "permit", "approver"].forEach(
      (word) => expect(label).toContain(word)
    );
    expect(label).toMatch(/tests and coverage/);
    expect(label).toMatch(/gate checks/);
  });

  it.each(["literacy-platform", "employer-hub"])(
    "%s is private client work, said in its label",
    (key) => {
      expect(isPrivateFigure(key)).toBe(true);
      expect(isPrivateFigure(` ${key} `)).toBe(true);
      expect(FIGURES[key].label).toMatch(/Client work, private\.$/);
    }
  );

  it.each(["site-org", "glassops"])("%s is not private", (key) => {
    expect(isPrivateFigure(key)).toBe(false);
    expect(FIGURES[key].label).not.toMatch(/private/i);
  });

  it.each([undefined, null, "", "unknown", "constructor", 7])(
    "isPrivateFigure is false for %p",
    (key) => {
      expect(isPrivateFigure(key)).toBe(false);
    }
  );

  it.each([
    undefined,
    "",
    "   ",
    "unknown",
    "constructor",
    "Glassops",
    null,
    7
  ])("draws nothing and hides the host for %p", (key) => {
    const el = mount(key);
    expect(img(el)).toBeNull();
    expect(svg(el)).toBeNull();
    expect(el.classList.contains("is-empty")).toBe(true);
  });

  it("redraws when the key changes", async () => {
    const el = mount("glassops");
    el.figureKey = "site-org";
    await flush();
    expect(img(el)).toBeNull();
    expect(svg(el).getAttribute("aria-label")).toBe(FIGURES["site-org"].label);
    el.figureKey = "employer-hub";
    await flush();
    expect(img(el).getAttribute("alt")).toBe(FIGURES["employer-hub"].label);
    el.figureKey = "nope";
    await flush();
    expect(img(el)).toBeNull();
    expect(el.classList.contains("is-empty")).toBe(true);
  });

  describe("light and dark", () => {
    it.each(Object.keys(IMAGE_FILES))(
      "%s shows the dark file when data-theme is dark",
      (key) => {
        document.documentElement.setAttribute("data-theme", "dark");
        expect(img(mount(key)).getAttribute("src")).toBe(
          `/resource/Case_Study_Images/${IMAGE_FILES[key]}-dark.webp`
        );
      }
    );

    it("shows the dark file when the system is dark and no theme is chosen", () => {
      systemDark = true;
      expect(img(mount("glassops")).getAttribute("src")).toMatch(
        /-dark\.webp$/
      );
    });

    it("shows the light file when the visitor chose light on a dark system", () => {
      systemDark = true;
      document.documentElement.setAttribute("data-theme", "light");
      expect(img(mount("glassops")).getAttribute("src")).toMatch(
        /-light\.webp$/
      );
    });

    it("shows the dark file when the visitor chose dark on a light system", () => {
      document.documentElement.setAttribute("data-theme", "dark");
      expect(isDarkTheme()).toBe(true);
      expect(img(mount("employer-hub")).getAttribute("src")).toMatch(
        /-dark\.webp$/
      );
    });

    it("switches when the header toggle changes data-theme", async () => {
      const el = mount("literacy-platform");
      expect(img(el).getAttribute("src")).toMatch(/-light\.webp$/);
      document.documentElement.setAttribute("data-theme", "dark");
      await new Promise((resolve) => setTimeout(resolve, 0));
      await flush();
      expect(img(el).getAttribute("src")).toMatch(/-dark\.webp$/);
      document.documentElement.setAttribute("data-theme", "light");
      await new Promise((resolve) => setTimeout(resolve, 0));
      await flush();
      expect(img(el).getAttribute("src")).toMatch(/-light\.webp$/);
    });

    it("switches when the system setting changes", async () => {
      const el = mount("literacy-platform");
      systemDark = true;
      mediaListeners.forEach((fn) => fn());
      await flush();
      expect(img(el).getAttribute("src")).toMatch(/-dark\.webp$/);
    });

    it("stops listening when removed", () => {
      const el = mount("glassops");
      expect(mediaListeners).toHaveLength(1);
      document.body.removeChild(el);
      expect(mediaListeners).toHaveLength(0);
    });

    it("falls back to light when matchMedia is missing", () => {
      window.matchMedia = undefined;
      expect(img(mount("glassops")).getAttribute("src")).toMatch(
        /-light\.webp$/
      );
    });
  });

  describe("source", () => {
    const dir = join(__dirname, "..");
    const html = readFileSync(join(dir, "caseStudyFigure.html"), "utf8");
    const css = readFileSync(join(dir, "caseStudyFigure.css"), "utf8");

    it("uses no literal colour in the markup or the style", () => {
      expect(html).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(|hsl\(|fill="|stroke="/i);
      expect(css).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(|hsl\(/i);
    });

    it("holds a 16 to 7 host box and keeps no 4 to 3 slot or thumbnail rules", () => {
      expect(css).toMatch(/aspect-ratio:\s*16 \/ 7/);
      expect(css).not.toMatch(/4 \/ 3|\.thumb|\.full|@container/);
    });

    it("keeps the drawing's text at 11 px or more", () => {
      const sizes = [...css.matchAll(/font-size:\s*(\d+)px/g)].map((m) =>
        Number(m[1])
      );
      expect(Math.min(...sizes)).toBeGreaterThanOrEqual(11);
    });
  });
});
