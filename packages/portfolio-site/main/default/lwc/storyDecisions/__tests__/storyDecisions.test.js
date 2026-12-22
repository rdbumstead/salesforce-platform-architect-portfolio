/**
 * @description       : Unit tests for storyDecisions: the alternatives and related decisions of
 *                      each of the four stories, the address each link opens, a blank or unknown
 *                      key drawing nothing, the checks that every named decision record exists in
 *                      docs/adr and that every in-site link has a Source_File record, the text
 *                      rules, and tokens only in the CSS.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @Created           : 11/20/2026
 **/
import { existsSync, readFileSync, readdirSync } from "fs";
import { join } from "path";
import { createElement } from "@lwc/engine-dom";
import StoryDecisions from "c/storyDecisions";
import { STORIES } from "../storyData";
import { jumpTo } from "c/sectionJump";

jest.mock(
  "c/footer",
  () => ({
    __esModule: true,
    REPO_URL:
      "https://github.com/rdbumstead/salesforce-platform-architect-portfolio"
  }),
  { virtual: true }
);

jest.mock(
  "@salesforce/community/basePath",
  () => ({ __esModule: true, default: "/portfolio" }),
  { virtual: true }
);

const KEYS = [
  "business-architecture",
  "nonprofit-solutions",
  "delivery",
  "glassops",
  "governance"
];
const ROOT = join(__dirname, "..", "..", "..", "..", "..", "..", "..");
const ADR_DIR = join(ROOT, "docs", "adr");
const META_DIR = join(
  ROOT,
  "packages",
  "portfolio-site",
  "main",
  "default",
  "customMetadata"
);

function create(storyKey) {
  const element = createElement("c-story-decisions", { is: StoryDecisions });
  if (storyKey !== undefined) {
    element.storyKey = storyKey;
  }
  document.body.appendChild(element);
  return element;
}

const qa = (element, selector) =>
  Array.from(element.shadowRoot.querySelectorAll(selector));
const within = (node, selector) => Array.from(node.querySelectorAll(selector));
const text = (node) => node.textContent.replace(/\s+/g, " ").trim();

describe("c-story-decisions", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
  });

  it.each(KEYS)("draws both sections for %s, alternatives first", (key) => {
    const element = create(key);
    const headings = qa(element, "h2.section-heading").map(text);
    expect(headings.slice(-2)).toEqual([
      "Alternatives considered",
      "Related decisions"
    ]);
    const sections = qa(element, "section");
    sections.forEach((section) => {
      const heading = section.querySelector("h2");
      expect(section.getAttribute("aria-labelledby")).toBe(heading.id);
    });
  });

  it.each(KEYS)(
    "gives %s a decision as a question, what I chose and what I weighed, each option with a reason",
    (key) => {
      const element = create(key);
      const decisions = qa(element, '[data-id="decision"]');
      expect(decisions).toHaveLength(STORIES[key].decisions.length);
      expect(decisions.length).toBeGreaterThanOrEqual(1);
      decisions.forEach((decision) => {
        const question = text(
          decision.querySelector('[data-id="decision-question"]')
        );
        expect(question.endsWith("?")).toBe(true);
        expect(
          decision.querySelector('[data-id="decision-question"]').tagName
        ).toBe("H3");
        const chose = text(
          decision.querySelector('[data-id="decision-chose"]')
        );
        expect(chose.startsWith("What I chose: ")).toBe(true);
        expect(chose.length).toBeGreaterThan("What I chose: ".length);
        const items = within(decision, '[data-id="alternative"]');
        expect(items.length).toBeGreaterThanOrEqual(1);
        items.forEach((item) => {
          expect(text(item.querySelector(".option")).length).toBeGreaterThan(0);
          expect(text(item.querySelector(".why")).length).toBeGreaterThan(0);
        });
      });
      expect(qa(element, '[data-id="alternative"]').length).toBeLessThanOrEqual(
        8
      );
    }
  );

  it("keeps each alternative under the decision it answers, with the question before the options", () => {
    const element = create("delivery");
    const questions = qa(element, '[data-id="decision-question"]').map(text);
    expect(questions).toEqual([
      "Where should the roadmap on this site come from?",
      "How should the checklist on this page stay current?",
      "Where should the public front end run?",
      "Should the static pages be prerendered at build time?"
    ]);
    const prerender = qa(element, '[data-id="decision"]')[3];
    expect(
      within(prerender, '[data-id="alternative"] .option').map(text)
    ).toEqual(["Prerender every page at build time."]);
    const frontEnd = qa(element, '[data-id="decision"]')[2];
    expect(within(frontEnd, '[data-id="alternative"] .option')).toHaveLength(3);
  });

  it("says plainly on Delivery which decisions are about the front end", () => {
    const element = create("delivery");
    expect(
      text(element.shadowRoot.querySelector('[data-id="lead"]'))
    ).toContain(
      "The last two are about the front end, which ADR-041, the architecture decision record linked below, explains in full."
    );
    expect(
      element.shadowRoot.querySelector('[data-id="lead"]')
        .previousElementSibling.tagName
    ).toBe("H2");
    [
      "business-architecture",
      "nonprofit-solutions",
      "glassops",
      "governance"
    ].forEach((key) => {
      expect(
        create(key).shadowRoot.querySelector('[data-id="lead"]')
      ).toBeNull();
    });
  });

  it("puts the Go choice and what it was chosen over in one decision on GlassOps", () => {
    const element = create("glassops");
    const decision = qa(element, '[data-id="decision"]').find((node) =>
      text(node.querySelector('[data-id="decision-question"]')).includes(
        "written in"
      )
    );
    expect(decision).toBeDefined();
    expect(
      text(decision.querySelector('[data-id="decision-chose"]'))
    ).toContain("Go");
    expect(text(decision.querySelector(".option"))).toContain("TypeScript");
  });

  it("names the nonprofit's platform decision and its other architecture decisions", () => {
    const element = create("nonprofit-solutions");
    expect(qa(element, '[data-id="decision-question"]').map(text)).toEqual([
      "Which platform should the nonprofit run on?",
      "How should each learner be stored?",
      "How should outreach follow ups be recorded?",
      "How should assessment and employment outcomes be recorded?"
    ]);
  });

  it("says what a decision record is above the related decisions", () => {
    const element = create("delivery");
    const line = element.shadowRoot.querySelector('[data-id="adr-explainer"]');
    expect(text(line)).toContain("architecture decision record");
    expect(line.previousElementSibling.getAttribute("data-section")).toBe(
      "decisions"
    );
  });

  it("draws no Outcome section for any story, so the case header meta line is the only place the proposal is stated", () => {
    [
      "business-architecture",
      "nonprofit-solutions",
      "delivery",
      "glassops",
      "governance"
    ].forEach((key) => {
      const element = create(key);
      expect(
        element.shadowRoot.querySelector('[data-id="outcome"]')
      ).toBeNull();
    });
    expect(JSON.stringify(STORIES)).not.toContain(
      "I proposed this design to the client"
    );
  });

  it("draws a business outcome under a related decision only on the story that gives it", () => {
    const delivery = create("delivery");
    const byAdr = {};
    qa(delivery, '[data-id="related-item"]').forEach((item) => {
      const adr = item.querySelector('[data-id="adr-link"]').dataset.adr;
      const line = item.querySelector('[data-id="related-outcome"]');
      byAdr[adr] = line ? text(line) : null;
    });
    expect(byAdr).toEqual({
      "008": null,
      "007": `What it prevents: ${STORIES.delivery.outcomes["007"]}`,
      "019": `What it prevents: ${STORIES.delivery.outcomes["019"]}`,
      "006": null,
      "044": null,
      "041": `What it bought: ${STORIES.delivery.outcomes["041"]}`
    });
    expect(byAdr["041"]).toContain("mobile LCP (largest contentful paint");
    expect(byAdr["041"]).toContain("about three times faster on a phone");
    expect(byAdr["041"]).toContain("route medians");
    expect(byAdr["041"]).toContain("lab runs");
    expect(byAdr["041"]).toContain("of the same kind and not exact");
    // Each range names its own run, so two runs never read as one.
    expect(byAdr["041"]).toContain(
      "2.22 to 2.92 s for the static pages (Lighthouse 12.6.1, 2026-11-12)"
    );
    expect(byAdr["041"]).toContain(
      "7.57 to 10.62 s for the Experience Cloud site (Lighthouse 11.4.0, 2026-10-29)"
    );
    const nonprofit = create("nonprofit-solutions");
    expect(qa(nonprofit, '[data-id="related-outcome"]').map(text)).toEqual([
      `What it means: ${STORIES["nonprofit-solutions"].outcomes["030"]}`
    ]);
    ["business-architecture", "glassops", "governance"].forEach((key) => {
      expect(qa(create(key), '[data-id="related-outcome"]')).toHaveLength(0);
    });
  });

  it("opens a record the docs viewer lists in the viewer, under the base path", () => {
    const element = create("nonprofit-solutions");
    const links = qa(element, '[data-id="adr-link"]');
    expect(links).toHaveLength(1);
    expect(links[0].getAttribute("href")).toBe("/portfolio/docs?doc=adr-030");
    expect(links[0].getAttribute("target")).toBeNull();
    expect(text(links[0])).toBe("ADR-030: Decision Matrix as Custom Metadata");
  });

  it("opens every related record in the docs viewer, never on GitHub", () => {
    [
      "business-architecture",
      "nonprofit-solutions",
      "delivery",
      "glassops",
      "governance"
    ].forEach((key) => {
      const element = create(key);
      qa(element, '[data-id="adr-link"]').forEach((link) => {
        expect(link.getAttribute("href")).toBe(
          `/portfolio/docs?doc=adr-${link.dataset.adr}`
        );
        expect(link.getAttribute("target")).toBeNull();
      });
    });
  });

  it("links the site story to the deploy decision", () => {
    const element = create("delivery");
    const numbers = qa(element, '[data-id="adr-link"]').map(
      (a) => a.dataset.adr
    );
    expect(numbers).toEqual(["008", "007", "019", "006", "044", "041"]);
  });

  it.each(KEYS)(
    "folds each alternative of %s into a closed details with the option as its summary",
    (key) => {
      const element = create(key);
      const folds = qa(element, 'details[data-id="alternative"]');
      const expected = STORIES[key].decisions.flatMap(
        (decision) => decision.alternatives
      );
      expect(folds).toHaveLength(expected.length);
      folds.forEach((fold, index) => {
        expect(fold.open).toBe(false);
        expect(text(fold.querySelector("summary"))).toBe(
          expected[index].option
        );
        expect(text(fold.querySelector(".why"))).toBe(expected[index].why);
      });
    }
  );

  it("keeps the related decisions open as plain links, not folded", () => {
    const element = create("delivery");
    const related = element.shadowRoot.querySelector('[data-id="related"]');
    expect(related.querySelector("details")).toBeNull();
    expect(qa(element, '[data-id="adr-link"]')).toHaveLength(6);
  });

  it("draws the intro line under the Alternatives heading only when set", () => {
    const plain = create("glassops");
    expect(plain.shadowRoot.querySelector('[data-id="intro"]')).toBeNull();
    const element = createElement("c-story-decisions", { is: StoryDecisions });
    element.storyKey = "glassops";
    element.intro = "  Four ways I could have built it.  ";
    document.body.appendChild(element);
    const intro = element.shadowRoot.querySelector('[data-id="intro"]');
    expect(text(intro)).toBe("Four ways I could have built it.");
    expect(intro.previousElementSibling.getAttribute("data-section")).toBe(
      "alternatives"
    );
  });

  it("marks the alternatives and decisions headings, and no story has Where it stands", () => {
    const hub = create("business-architecture");
    ["alternatives", "decisions"].forEach((slug) => {
      expect(
        hub.shadowRoot.querySelectorAll(`h2[data-section="${slug}"]`)
      ).toHaveLength(1);
    });
    expect(
      hub.shadowRoot.querySelector('[data-section="where-it-stands"]')
    ).toBeNull();
  });

  it.each(["alternatives", "decisions"])(
    "scrolls to and focuses %s when the contents list asks",
    (slug) => {
      const element = create("business-architecture");
      const target = element.shadowRoot.querySelector(
        `[data-section="${slug}"]`
      );
      target.scrollIntoView = jest.fn();
      target.focus = jest.fn();
      jumpTo(slug);
      expect(target.scrollIntoView).toHaveBeenCalledTimes(1);
      expect(target.focus).toHaveBeenCalledWith({ preventScroll: true });
    }
  );

  it("stops listening for a jump once it is removed", () => {
    const element = create("delivery");
    const target = element.shadowRoot.querySelector(
      '[data-section="decisions"]'
    );
    target.scrollIntoView = jest.fn();
    document.body.removeChild(element);
    jumpTo("decisions");
    expect(target.scrollIntoView).not.toHaveBeenCalled();
  });

  it.each([undefined, "", "   ", "unknown", "constructor", "__proto__"])(
    "draws nothing for the key %p",
    (key) => {
      const element = create(key);
      expect(element.shadowRoot.querySelector("section")).toBeNull();
      expect(element.shadowRoot.querySelector("h2")).toBeNull();
    }
  );
});

describe("the story data", () => {
  const entries = KEYS.flatMap((key) =>
    STORIES[key].related.map((entry) => [key, entry])
  );

  it("holds exactly the five stories", () => {
    expect(Object.keys(STORIES).sort()).toEqual([...KEYS].sort());
  });

  it("gives every story at least one decision with a question that ends in a question mark", () => {
    KEYS.forEach((key) => {
      expect(STORIES[key].decisions.length).toBeGreaterThanOrEqual(1);
      STORIES[key].decisions.forEach((decision) => {
        expect(decision.question.endsWith("?")).toBe(true);
        expect(decision.chose.trim().length).toBeGreaterThan(0);
        expect(decision.alternatives.length).toBeGreaterThanOrEqual(1);
      });
    });
  });

  it("gives an outcome only to a decision the same story lists", () => {
    KEYS.forEach((key) => {
      const listed = STORIES[key].related.map((entry) => entry.adr);
      Object.keys(STORIES[key].outcomes || {}).forEach((adr) => {
        expect(listed).toContain(adr);
      });
    });
  });

  it.each(entries)("%s names a decision record that exists", (_key, entry) => {
    const file = readdirSync(ADR_DIR).find((name) =>
      name.startsWith(`${entry.adr}-`)
    );
    expect(file).toBeDefined();
    const heading = readFileSync(join(ADR_DIR, file), "utf8").split(/\r?\n/)[0];
    expect(heading.startsWith(`# ADR-${entry.adr}: `)).toBe(true);
    expect(entry.onDocs ? file : entry.file).toBe(file);
    expect(existsSync(join(ADR_DIR, file))).toBe(true);
  });

  it.each(entries)(
    "%s opens in the docs viewer only when the viewer lists it",
    (_key, entry) => {
      const record = join(
        META_DIR,
        `Source_File.docs_adr_${entry.adr}.md-meta.xml`
      );
      expect(existsSync(record)).toBe(entry.onDocs);
    }
  );

  it("follows the writing rules: no dash, no semicolon, no hyphen as punctuation", () => {
    const all = [];
    KEYS.forEach((key) => {
      if (STORIES[key].lead) all.push(STORIES[key].lead);
      STORIES[key].decisions.forEach((decision) => {
        all.push(decision.question, decision.chose);
        decision.alternatives.forEach((item) =>
          all.push(item.option, item.why)
        );
      });
      Object.values(STORIES[key].outcomeLeads || {}).forEach((line) =>
        all.push(line)
      );
      STORIES[key].related.forEach((entry) => all.push(entry.note));
      if (STORIES[key].outcome) all.push(STORIES[key].outcome);
      Object.values(STORIES[key].outcomes || {}).forEach((line) =>
        all.push(line)
      );
    });
    all.forEach((line) => {
      expect(line).not.toMatch(/[–—;]/);
      expect(line).not.toMatch(/ - /);
    });
  });

  it("names no vendor product, private note or open source toolkit", () => {
    const joined = JSON.stringify(STORIES).toLowerCase();
    [
      "gearset",
      "copado",
      "flosum",
      "autorabit",
      "opsera",
      "sfdx-hardis",
      "cumulusci",
      "sfpowerscripts",
      "private"
    ].forEach((name) => {
      expect(joined).not.toContain(name);
    });
  });
});

describe("storyDecisions.css", () => {
  const css = readFileSync(
    join(__dirname, "..", "storyDecisions.css"),
    "utf8"
  ).replace(/\/\*[\s\S]*?\*\//g, "");

  it("uses tokens for colour and no literal colour", () => {
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(css).not.toMatch(/\brgba?\(/);
  });

  it("keeps each link row at least 24 px tall", () => {
    expect(css).toMatch(/min-height:\s*24px/);
  });
});
