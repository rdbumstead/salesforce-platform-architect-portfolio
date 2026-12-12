/**
 * @description       : Unit tests for pillarBStory: the six sections, captioned tables, the cost sources,
 *                      pre-sales framing, no video prototype, the architecture image
 *                      and its alt text and link, the decision matrix under section 3, the list
 *                      markers, the repeats cut, the cost table as phone cards, and tokens only
 *                      in the CSS.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @Created           : 10/22/2026
 **/
import { readFileSync } from "fs";
import { join } from "path";
import { createElement } from "@lwc/engine-dom";
import PillarBStory from "c/pillarBStory";
import { jumpTo } from "c/sectionJump";

jest.mock(
  "c/motionPreference",
  () => ({
    scrollBehavior: jest.fn(() => "auto"),
    isReduced: jest.fn(() => false)
  }),
  { virtual: true }
);

const HEADINGS = [
  "Context",
  "Discovery",
  "The decision matrix",
  "Cost and effort",
  "Approach",
  "Outcome",
  "What I would revisit"
];

function createComponent() {
  const element = createElement("c-pillar-b-story", { is: PillarBStory });
  document.body.appendChild(element);
  return element;
}

const q = (element, selector) => element.shadowRoot.querySelector(selector);
const qa = (element, selector) =>
  Array.from(element.shadowRoot.querySelectorAll(selector));
const text = (node) => node.textContent.replace(/\s+/g, " ").trim();

describe("c-pillar-b-story", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    jest.clearAllMocks();
  });

  it("renders the seven section headings in order", () => {
    const element = createComponent();
    expect(qa(element, "h2.story-heading").map(text)).toEqual(HEADINGS);
  });

  it("gives both tables a caption and header cells with scope", () => {
    const element = createComponent();
    const tables = qa(element, "table");
    expect(tables).toHaveLength(3);
    tables.forEach((table) => {
      expect(text(table.querySelector("caption")).length).toBeGreaterThan(0);
      expect(table.querySelectorAll('th[scope="col"]').length).toBeGreaterThan(
        0
      );
      expect(table.querySelectorAll('th[scope="row"]').length).toBeGreaterThan(
        0
      );
    });
    expect(text(tables[0].querySelector("caption"))).toBe(
      "Lifecycle concepts mapped to each option's objects"
    );
    expect(tables[2].querySelectorAll("tbody tr")).toHaveLength(3);
  });

  it("marks Education Cloud names as not verified in an org", () => {
    const element = createComponent();
    expect(text(q(element, ".footnote"))).toContain(
      "They are not verified in an org."
    );
  });

  it("names a public source on every ROI row", () => {
    const element = createComponent();
    const rows = q(element, ".cost-table").querySelectorAll("tbody tr");
    rows.forEach((row) => {
      const links = row.querySelectorAll("a[href^='https://']");
      expect(links.length).toBeGreaterThan(0);
      links.forEach((a) => expect(a.rel).toBe("noopener noreferrer"));
    });
  });

  it("cites the public Power of Us and Nonprofit pricing pages and has no placeholder left", () => {
    const element = createComponent();
    const rows = q(element, ".cost-table").querySelectorAll("tbody tr");
    const hrefs = (row) =>
      Array.from(row.querySelectorAll("a")).map((a) => a.getAttribute("href"));
    const powerOfUs =
      "https://help.salesforce.com/s/articleView?id=000385150&language=en_US&type=1";
    expect(hrefs(rows[0])).toContain(powerOfUs);
    expect(hrefs(rows[2])).toContain(powerOfUs);
    expect(hrefs(rows[2])).toContain(
      "https://www.salesforce.com/nonprofit/pricing/"
    );
    expect(text(rows[2])).toContain("$70 per user per month");
    expect(q(element, ".placeholder")).toBeNull();
    expect(text(q(element, "article"))).not.toMatch(/PLACEHOLDER/);
    expect(text(q(element, '[data-id="licence-sources"]'))).toContain(
      "read on 28 October 2026"
    );
  });

  it("ends with what I would revisit, after the outcome", () => {
    const element = createComponent();
    const outcome = q(element, '[data-section="outcome"]');
    const revisit = q(element, '[data-section="revisit"]');
    expect(
      outcome.compareDocumentPosition(revisit) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    expect(text(revisit.querySelector("h2"))).toBe("What I would revisit");
    expect(text(revisit)).toContain("no assigned technical resource");
  });

  it("cites no scratch org reference as a cost source", () => {
    const element = createComponent();
    const hrefs = qa(element, ".cost-table a").map((a) =>
      a.getAttribute("href")
    );
    expect(hrefs.some((href) => href.includes("scratch-orgs"))).toBe(false);
  });

  it("links the client's ten Power of Us licences to the public P10 page", () => {
    const element = createComponent();
    const item = q(element, '[data-id="client-licences"]');
    expect(text(item)).toContain("ten free licences under Power of Us");
    expect(text(item)).not.toContain("Power of Us (Power of Us");
    const link = item.querySelector("a");
    expect(link.getAttribute("href")).toBe(
      "https://help.salesforce.com/s/articleView?id=000385150&language=en_US&type=1"
    );
    expect(link.target).toBe("_blank");
    expect(link.rel).toBe("noopener noreferrer");
  });

  it("opens section 2 with the two parts: pre-sales, then the paid build I led", () => {
    const element = createComponent();
    const discovery = q(element, '[data-section="discovery"]');
    const first = discovery.querySelector("p:not(.story-label)");
    expect(first.dataset.id).toBe("framing");
    expect(text(first)).toBe(
      "I ran this in two parts. First a pre-sales cycle: discovery, a demo and the decision matrix below, before the nonprofit chose a platform. Then a paid engagement, in which I led the build."
    );
  });

  it("has no video prototype section and no D3 or D8 placeholder", () => {
    const element = createComponent();
    expect(q(element, '[data-section="video"]')).toBeNull();
    expect(q(element, '[data-placeholder="D3"]')).toBeNull();
    expect(q(element, '[data-placeholder="D8"]')).toBeNull();
    expect(text(q(element, "article"))).not.toMatch(/video/i);
  });

  it("shows the redrawn architecture from NL_Assets with alt text", () => {
    const element = createComponent();
    const img = q(element, "img.architecture-image");
    expect(img.getAttribute("src")).toContain(
      "NL_Assets/minimalist-architecture.svg"
    );
    expect(img.getAttribute("alt")).toContain("Object model");
    expect(text(q(element, "figcaption"))).toBe(
      "Redrawn from public object names.Open full size"
    );
    expect(qa(element, "ul.decisions li")).toHaveLength(7);
  });

  it("links the architecture image to its full size file in a new tab", () => {
    const element = createComponent();
    const link = q(element, "a.architecture-link");
    expect(link.contains(q(element, "img.architecture-image"))).toBe(true);
    expect(link.getAttribute("href")).toContain(
      "NL_Assets/minimalist-architecture.svg"
    );
    expect(link.target).toBe("_blank");
    expect(link.rel).toBe("noopener noreferrer");
    expect(q(element, "a.full-size-link").getAttribute("href")).toBe(
      link.getAttribute("href")
    );
  });

  it("puts the decision matrix right after section 3 and before section 4", () => {
    const element = createComponent();
    const matrix = q(element, "c-decision-matrix");
    expect(matrix).not.toBeNull();
    const three = q(element, '[data-id="matrix-intro"]');
    const four = q(element, '[data-section="cost"]');
    expect(
      three.compareDocumentPosition(matrix) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    expect(
      matrix.compareDocumentPosition(four) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
  });

  it("says fundraising is out of scope once and keeps the outcome to two sentences", () => {
    const element = createComponent();
    const all = text(q(element, "article"));
    expect(all.match(/fundraising is out of scope/gi)).toHaveLength(1);
    const outcome = text(
      q(element, '[data-section="outcome"] p:not(.story-label)')
    );
    expect(outcome.match(/\./g)).toHaveLength(2);
    expect(outcome).toContain("user acceptance testing");
    expect(outcome).toContain("I led the build");
  });

  it("labels every cost table cell for the phone card layout", () => {
    const element = createComponent();
    const cells = qa(element, ".cost-table tbody td");
    expect(cells).toHaveLength(12);
    cells.forEach((cell) => {
      expect(cell.dataset.label).toMatch(
        /^(Licence model|Implementation effort|Why|Source)$/
      );
    });
  });

  it("labels every lifecycle table cell so the table stacks as label and value pairs on a phone", () => {
    const element = createComponent();
    const table = q(element, ".lifecycle-table");
    expect(table.classList.contains("stack-table")).toBe(true);
    const cells = qa(element, ".lifecycle-table tbody td");
    expect(cells).toHaveLength(30);
    cells.forEach((cell) => {
      expect(cell.dataset.label).toMatch(
        /^(NPSP and PMM|Education Cloud\*|What to watch)$/
      );
    });
    const css = readFileSync(join(__dirname, "..", "pillarBStory.css"), "utf8");
    const phone = css.slice(css.indexOf("max-width: 599.98px"));
    expect(phone).toMatch(/\.stack-table td\[data-label\]::before/);
    expect(phone).toMatch(/\.stack-table td:empty\s*\{\s*display:\s*none/);
  });

  it("gives the section headings the section size and the sub headings the panel size", () => {
    const element = createComponent();
    qa(element, "h2.story-heading").forEach((heading) => {
      expect(heading.classList.contains("section-heading")).toBe(true);
      expect(heading.classList.contains("section-heading-panel")).toBe(false);
    });
    const subs = qa(element, "h3.sub-heading");
    expect(subs.length).toBeGreaterThan(0);
    subs.forEach((heading) => {
      expect(heading.classList.contains("section-heading-panel")).toBe(true);
    });
  });

  it("keeps a gap between two paragraphs in a section", () => {
    const css = readFileSync(join(__dirname, "..", "pillarBStory.css"), "utf8");
    expect(css).toMatch(
      /\.story-section > p \{[^}]*margin:\s*0 0 var\(--pf-space-3\)/
    );
  });

  it("sets list markers back, because the shared reset removes them", () => {
    const css = readFileSync(join(__dirname, "..", "pillarBStory.css"), "utf8");
    expect(css).toMatch(
      /\.facts,\s*\.decisions,\s*\.not-built\s*\{[^}]*list-style:\s*disc/
    );
    expect(css).toMatch(/max-width:\s*599\.98px/);
  });

  it("never names the client", () => {
    const element = createComponent();
    const all = text(q(element, "article"));
    expect(all).toContain("adult literacy nonprofit");
    expect(all).not.toMatch(/regional/i);
    expect(all).not.toMatch(/Greenville|GLA\b|Literacy Association/);
  });

  it("styles only with design tokens, never a hex colour", () => {
    const css = readFileSync(join(__dirname, "..", "pillarBStory.css"), "utf8");
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
  });

  it("gives the tables a plain wrapper, with no focus stop and no scrolls sideways name", () => {
    const element = createComponent();
    expect(qa(element, ".table-scroll")).toHaveLength(0);
    expect(qa(element, ".table-wrap")).toHaveLength(3);
    qa(element, ".table-wrap").forEach((wrap) => {
      expect(wrap.hasAttribute("tabindex")).toBe(false);
      expect(wrap.hasAttribute("role")).toBe(false);
      expect(wrap.hasAttribute("aria-label")).toBe(false);
    });
  });

  it("opens four lifecycle rows that carry a note and folds the other six", () => {
    const element = createComponent();
    const [open, folded] = qa(element, ".lifecycle-table");
    expect(open.querySelectorAll("tbody tr")).toHaveLength(4);
    open.querySelectorAll('td[data-label="What to watch"]').forEach((cell) => {
      expect(text(cell).length).toBeGreaterThan(0);
    });
    expect(folded.querySelectorAll("tbody tr")).toHaveLength(6);
    expect(folded.closest("details.lifecycle-more")).not.toBeNull();
    expect(q(element, "details.lifecycle-more").hasAttribute("open")).toBe(
      false
    );
    expect(open.closest("details")).toBeNull();
  });

  it("keeps all eleven cost sources", () => {
    const element = createComponent();
    expect(qa(element, ".cost-table td[data-label='Source'] a")).toHaveLength(
      11
    );
  });

  it("puts the design figure beside its decisions from 900 px and caps story text at about 75 characters", () => {
    const element = createComponent();
    const layout = q(element, ".design-layout");
    expect(layout.querySelector("figure.architecture")).not.toBeNull();
    expect(layout.querySelector("ul.decisions")).not.toBeNull();
    const css = readFileSync(join(__dirname, "..", "pillarBStory.css"), "utf8");
    expect(css).toMatch(
      /@media \(min-width: 900px\)[\s\S]*grid-template-columns/
    );
    expect(css).toMatch(/max-width:\s*75ch/);
  });

  it("marks the six sections the contents list jumps to", () => {
    const element = createComponent();
    ["client", "discovery", "cost", "design", "outcome", "revisit"].forEach(
      (slug) => {
        expect(q(element, `[data-section="${slug}"]`)).not.toBeNull();
      }
    );
    expect(q(element, '[data-section="matrix"]')).toBeNull();
    expect(q(element, '[data-section="roi"]')).toBeNull();
    const css = readFileSync(join(__dirname, "..", "pillarBStory.css"), "utf8");
    expect(css).toMatch(/scroll-margin-top:\s*88px/);
  });

  it("scrolls to and focuses a section on a section jump, and stops after removal", () => {
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = jest.fn();
    try {
      const element = createComponent();
      jumpTo("cost");
      expect(Element.prototype.scrollIntoView).toHaveBeenCalledTimes(1);
      expect(element.shadowRoot.activeElement).toBe(
        q(element, '[data-section="cost"]')
      );
      document.body.removeChild(element);
      jumpTo("design");
      expect(Element.prototype.scrollIntoView).toHaveBeenCalledTimes(1);
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });

  it("names each jump target after its heading, so focus lands on a named section", () => {
    const element = createComponent();
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = jest.fn();
    try {
      ["client", "discovery", "cost", "design", "outcome", "revisit"].forEach(
        (slug) => {
          const section = q(element, `[data-section="${slug}"]`);
          const id = section.getAttribute("aria-labelledby");
          expect(id).toBeTruthy();
          const heading = q(element, `[id="${id}"]`);
          expect(heading).toBe(section.querySelector("h2"));
          jumpTo(slug);
          expect(element.shadowRoot.activeElement).toBe(section);
        }
      );
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });

  it("labels each section with the part of the story it tells", () => {
    const element = createComponent();
    const labelOf = (section) =>
      text(q(element, `[data-section="${section}"] .story-label`));
    expect(labelOf("client")).toBe("Context");
    expect(labelOf("discovery")).toBe("Context");
    expect(labelOf("cost")).toBe("Decision");
    expect(labelOf("design")).toBe("Decision");
    expect(labelOf("outcome")).toBe("Outcome");
    expect(q(element, '[data-section="revisit"] .story-label')).toBeNull();
  });

  it("draws each label as a plain line before its heading, not as a heading", () => {
    const element = createComponent();
    qa(element, ".story-label").forEach((label) => {
      expect(label.tagName).toBe("P");
      const next = label.nextElementSibling;
      expect(next.tagName).toBe("H2");
    });
    expect(qa(element, "h2")).toHaveLength(7);
  });

  it("draws the business outcome under each architecture decision that has one", () => {
    const element = createComponent();
    const items = qa(element, ".decisions > li");
    expect(items).toHaveLength(7);
    const outcomes = items.map((li) => {
      const line = li.querySelector('[data-id="decision-outcome"]');
      return line ? text(line) : null;
    });
    expect(outcomes).toEqual([
      "Why it matters: The aim is the least to keep running, because no one is assigned to look after Salesforce.",
      "What staff keep: Staff keep the household model they know, where Person Accounts would be a change from it.",
      "Where outcomes sit: Assessment, employment and referral outcomes sit on the learner's record, ready for the state report.",
      "What it gives them: Volunteer tutors, their shifts and hours can be managed on the platform, with a free package.",
      null,
      "How staff work: Attendance is a service delivery too, so staff record an observation the way they record attendance.",
      null
    ]);
    outcomes.filter(Boolean).forEach((line) => {
      expect(line).not.toMatch(/[\u2013\u2014;]| - /);
    });
  });

  it("never opens two outcome lines on the page with the same label", () => {
    const element = createComponent();
    const labels = qa(element, ".business-outcome-label").map(text);
    expect(new Set(labels).size).toBe(labels.length);
  });

  it("names what each architecture decision was chosen over, from the page", () => {
    const element = createComponent();
    const items = qa(element, ".decisions > li");
    const over = items.map((li) => {
      const line = li.querySelector('[data-id="chosen-over"]');
      return line ? text(line) : null;
    });
    expect(over).toEqual([
      "Chosen over: a fuller model that uses every object the packages offer.",
      "Chosen over: Person Accounts. The reasons are under Alternatives considered.",
      "Chosen over: the native outcome features of Nonprofit Cloud.",
      "Chosen over: custom volunteer objects, which Education Cloud would have needed.",
      "Chosen over: a custom outreach object.",
      "Chosen over: an object of its own for observations.",
      null
    ]);
  });

  it("says what decided the matrix and that no criterion was a knock out", () => {
    const element = createComponent();
    const line = text(q(element, '[data-id="what-decided"]'));
    expect(line).toContain("What decided it.");
    expect(line).toContain("No criterion was a knock out. All ten are scored");
    expect(line).toContain("Licence cost at ten users");
    expect(line).toContain("Maintenance with no technical resource");
    expect(line).not.toMatch(/[\u2013\u2014;]| - /);
  });

  it("expands NPSP, PMM and V4S where the page first uses them", () => {
    const element = createComponent();
    const line = text(q(element, '[data-id="terms"]'));
    expect(line).toContain("NPSP (Nonprofit Success Pack)");
    expect(line).toContain("PMM (Program Management Module)");
    expect(line).toContain("V4S, Volunteers for Salesforce");
  });
});
