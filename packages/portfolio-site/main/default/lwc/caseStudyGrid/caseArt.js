/**
 * The art strip across the foot of a featured home case card, one drawing per figure key, each
 * drawn from the real case: the literacy nonprofit's first five matrix rows with their scores,
 * the Employer Hub's inquiry path on standard objects, how this site's build, pages and functions
 * meet the org, and the six release steps each governed deploy runs through. The
 * strip is decoration beside the card's own words, so the card hides it from assistive
 * technology. A key with no drawing gives none.
 * Every shape is plain data here and the card draws it in one SVG template, so the colours come
 * from the site tokens in the card's CSS and follow the light and dark themes.
 */

/** The drawing's coordinate box. The strip scales it to fit and keeps it centred. */
export const ART_VIEWBOX = "0 0 340 120";

// A box's width for its label at the strip's 9.5 unit type, with room on each side.
function boxWidth(text) {
  return Math.round(14 + text.length * 5.4);
}

function box(key, text, cx, cy, extra = {}) {
  const width = boxWidth(text);
  return {
    rect: {
      key: `${key}-box`,
      x: cx - width / 2,
      y: cy - 12,
      width,
      height: 24,
      rx: 6,
      cls: extra.strong ? "art-box art-box-strong" : "art-box",
      opacity: null
    },
    text: {
      key: `${key}-text`,
      x: cx,
      y: cy + 3.5,
      anchor: "middle",
      cls: "art-label",
      text
    }
  };
}

function drawing(boxes, paths, extra = {}) {
  return {
    rects: [...(extra.rects || []), ...boxes.map((b) => b.rect)],
    texts: [...(extra.texts || []), ...boxes.map((b) => b.text)],
    paths,
    circles: extra.circles || []
  };
}

// The first five rows of the literacy nonprofit's decision matrix, as scored in the org:
// NPSP with PMM, Nonprofit Cloud and Education Cloud, each 1 to 5. A darker cell scores higher,
// and a 5 stops at half strength so the digit on it stays legible.
const MATRIX_ROWS = [
  ["Licence cost", [5, 5, 2]],
  ["Classes", [5, 5, 2]],
  ["Tutors", [4, 5, 1]],
  ["Reporting", [2, 4, 4]],
  ["Upkeep", [5, 2, 2]]
];
const MATRIX_OPTIONS = ["NPSP", "Nonprofit", "Education"];

function matrixArt() {
  const rects = [];
  const texts = [];
  MATRIX_OPTIONS.forEach((option, column) => {
    texts.push({
      key: `col-${column}`,
      x: 152 + column * 66,
      y: 12,
      anchor: "middle",
      cls: column === 0 ? "art-label art-label-strong" : "art-label art-muted",
      text: option
    });
  });
  MATRIX_ROWS.forEach(([label, scores], row) => {
    const y = 18 + row * 20;
    texts.push({
      key: `row-${row}`,
      x: 112,
      y: y + 12,
      anchor: "end",
      cls: "art-label art-muted",
      text: label
    });
    scores.forEach((score, column) => {
      rects.push({
        key: `cell-${row}-${column}`,
        x: 124 + column * 66,
        y,
        width: 56,
        height: 16,
        rx: 4,
        cls: "art-cell",
        opacity: (score * 0.1).toFixed(2)
      });
      texts.push({
        key: `score-${row}-${column}`,
        x: 152 + column * 66,
        y: y + 11.5,
        anchor: "middle",
        cls: "art-label",
        text: String(score)
      });
    });
  });
  return { rects, texts, paths: [], circles: [] };
}

// The Employer Hub: a web form becomes a case on the partner's account. Service requests are
// met from the case and money requests run through an opportunity to a contract, and the
// dashboards report from the same records.
function flowArt() {
  const boxes = [
    box("form", "Web form", 34, 60),
    box("case", "Case", 108, 60, { strong: true }),
    box("service", "Service", 192, 30),
    box("opportunity", "Opportunity", 192, 90),
    box("dashboards", "Dashboards", 292, 30),
    box("contract", "Contract", 292, 90)
  ];
  const paths = [
    { key: "form-case", d: "M62 60H89" },
    { key: "case-service", d: "M127 60H144V30H168" },
    { key: "case-opportunity", d: "M144 60V90H156" },
    { key: "service-dashboards", d: "M216 30H260" },
    { key: "opportunity-contract", d: "M228 90H265" }
  ];
  return drawing(boxes, paths);
}

// This site: a GitHub build reads the org and deploys static pages to Cloudflare. A visitor
// loads them, and a form or lab request goes through a Cloudflare function back to the org.
function orgArt() {
  const boxes = [
    box("org", "Salesforce org", 58, 34, { strong: true }),
    box("build", "GitHub build", 172, 34),
    box("cloudflare", "Cloudflare", 284, 34),
    box("visitor", "Visitor", 284, 92),
    box("function", "Function", 172, 92)
  ];
  const paths = [
    { key: "build-org", d: "M131 34H107" },
    { key: "build-cloudflare", d: "M213 34H249" },
    { key: "cloudflare-visitor", d: "M284 46V80" },
    { key: "visitor-function", d: "M258 92H202" },
    { key: "function-org", d: "M142 92H58V46" }
  ];
  return drawing(boxes, paths);
}

// The governed release: the six steps each deploy runs, each passed.
const PIPE_STEPS = ["Plan", "Validate", "Gate", "Deploy", "Verify", "Report"];

function pipeArt() {
  const circles = [];
  const texts = [];
  const paths = [];
  PIPE_STEPS.forEach((step, index) => {
    const cx = 30 + index * 56;
    circles.push({ key: `step-${index}`, cx, cy: 52, r: 15, cls: "art-step" });
    paths.push({
      key: `tick-${index}`,
      d: `M${cx - 6} 52l4.5 4.5 8-9`,
      cls: "art-tick"
    });
    if (index > 0) {
      paths.push({
        key: `link-${index}`,
        d: `M${cx - 41} 52H${cx - 15}`,
        cls: "art-line art-line-ok"
      });
    }
    texts.push({
      key: `name-${index}`,
      x: cx,
      y: 88,
      anchor: "middle",
      cls: "art-label",
      text: step
    });
  });
  return { rects: [], texts, paths, circles };
}

const ART = {
  "literacy-platform": matrixArt,
  "employer-hub": flowArt,
  "site-org": orgArt,
  glassops: pipeArt
};

/**
 * The drawing for a figure key, with a class on every path, or null for a key with none.
 * @param {*} key a Card_Figure__c value
 * @returns {{rects: object[], texts: object[], paths: object[], circles: object[]}|null} shapes
 */
export function artFor(key) {
  const k = typeof key === "string" ? key.trim() : "";
  if (!Object.prototype.hasOwnProperty.call(ART, k)) {
    return null;
  }
  const art = ART[k]();
  return {
    ...art,
    paths: art.paths.map((path) => ({ cls: "art-line", ...path }))
  };
}
