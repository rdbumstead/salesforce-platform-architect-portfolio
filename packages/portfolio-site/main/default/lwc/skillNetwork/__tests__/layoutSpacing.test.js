/**
 * @description       : Spacing measure for the skills graph. Mounts the real component on
 *                      a fixture shaped like production (59 skills in 12 categories, 11 roles, 5 projects,
 *                      58 role links and 17 project links, read only from production with record Ids
 *                      replaced and role and project names replaced by placeholders of the same length,
 *                      plus the 8 certifications and their 16 skill links, read only from production
 *                      on 2026-10-26 with record Ids replaced),
 *                      runs the real layoutGraph on the real D3_Library build, and measures what the
 *                      template draws: label boxes that overlap, labels that sit on another node, circles
 *                      that overlap, the smallest gap between category clusters, nodes held on the clamp
 *                      at the box edge, and labels outside the view once the opening fit is applied.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @Created           : 10/22/2026
 **/
import { createElement } from "@lwc/engine-dom";
import SkillNetwork from "c/skillNetwork";
// Same module as the component, which the site pins.
// eslint-disable-next-line @lwc/lwc/newer-version-available
import { graphql } from "lightning/uiGraphQLApi";
import { loadGraphEngine, layoutGraph } from "c/graphEngine";
import getCertificationLinks from "@salesforce/apex/SkillGraphController.getCertificationLinks";

const fs = require("fs");
const path = require("path");
const vm = require("vm");

const PAYLOAD = require("./data/productionSkills.json");
const CERTIFICATIONS = require("./data/productionCertifications.json");
// The live read of 2026-12-09: 99 skills in 11 categories, with Ids replaced.
const LIVE_PAYLOAD = require("./data/liveSkills.json");
const LIVE_CERTIFICATIONS = require("./data/liveCertifications.json");

// Text metrics from skillNetwork.css: node labels are 12px in the sans face, category labels
// 13px in the mono face. Average character widths are 0.56em (sans) and 0.6em (mono). A box
// runs from 0.75em above the first baseline to 0.25em below the last, and a node label's
// second line sits 14 units under its first.
const NODE_FONT = 12;
const NODE_CHAR = 0.56 * NODE_FONT;
const LINE_HEIGHT = 14;
const CATEGORY_FONT = 13;
const CATEGORY_CHAR = 0.6 * CATEGORY_FONT;

jest.mock(
  "lightning/uiGraphQLApi",
  () => {
    const {
      createTestWireAdapter
    } = require("@salesforce/wire-service-jest-util");
    const universal = jest.requireActual("lightning/uiGraphQLApi");
    return {
      __esModule: true,
      default: universal.default,
      graphql: createTestWireAdapter(jest.fn()),
      gql: jest.fn()
    };
  },
  { virtual: true }
);

jest.mock(
  "@salesforce/apex/SkillGraphController.getCertificationLinks",
  () => {
    const { createApexTestWireAdapter } = require("@salesforce/sfdx-lwc-jest");
    return { default: createApexTestWireAdapter(jest.fn()) };
  },
  { virtual: true }
);

jest.mock(
  "c/graphEngine",
  () => {
    const actual = jest.requireActual("c/graphEngine");
    return {
      loadGraphEngine: jest.fn(),
      layoutGraph: jest.fn(),
      attachPanZoom: jest.fn(),
      attachNodeDrag: jest.fn(),
      boundsOf: actual.boundsOf,
      fitTransform: actual.fitTransform
    };
  },
  { virtual: true }
);

jest.mock(
  "c/analyticsService",
  () => ({
    trackEvent: jest.fn(),
    EVENTS: {
      SKILLS_VIEW_CHANGED: "skills_view_changed",
      SKILL_SELECTED: "skill_selected"
    }
  }),
  { virtual: true }
);

function loadD3() {
  const source = fs
    .readFileSync(
      path.join(
        __dirname,
        "..",
        "..",
        "..",
        "staticresources",
        "D3_Library.js"
      ),
      "utf8"
    )
    .replace(/\r\n/g, "\n");
  const fakeWindow = { setTimeout, clearTimeout, setInterval, clearInterval };
  fakeWindow.window = fakeWindow;
  fakeWindow.self = fakeWindow;
  const context = vm.createContext(fakeWindow);
  vm.runInContext(source, context, { filename: "D3_Library.js" });
  return vm.runInContext("globalThis", context).d3;
}

async function flushPromises() {
  for (let i = 0; i < 5; i++) {
    await Promise.resolve();
  }
}

function num(element, name) {
  return Number(element.getAttribute(name));
}

// The box a text element covers, from its x, y, anchor and the character count of its longest
// line. A node label draws each line as a tspan.
function textBox(element, charWidth, fontSize, lineHeight = LINE_HEIGHT) {
  const spans = [...element.querySelectorAll("tspan")];
  const lines = spans.length
    ? spans.map((span) => span.textContent.trim())
    : [element.textContent.trim()];
  const width = Math.max(...lines.map((line) => line.length)) * charWidth;
  const x = num(element, "x");
  const anchor = element.getAttribute("text-anchor") || "start";
  let left = x;
  if (anchor === "middle") {
    left = x - width / 2;
  } else if (anchor === "end") {
    left = x - width;
  }
  const y = num(element, "y");
  return {
    left,
    right: left + width,
    top: y - 0.75 * fontSize,
    bottom: y + (lines.length - 1) * lineHeight + 0.25 * fontSize
  };
}

function boxesOverlap(a, b) {
  return (
    a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
  );
}

function boxHitsCircle(box, circle) {
  const nearX = Math.min(Math.max(circle.x, box.left), box.right);
  const nearY = Math.min(Math.max(circle.y, box.top), box.bottom);
  return Math.hypot(circle.x - nearX, circle.y - nearY) < circle.r;
}

function overlappingPairs(labels) {
  const boxes = labels.map((label) => label.box);
  let pairs = 0;
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      if (boxesOverlap(boxes[i], boxes[j])) {
        pairs++;
      }
    }
  }
  return pairs;
}

// Every label the SVG shows right now, node labels tagged with their own node id.
function visibleLabels(element) {
  const root = element.shadowRoot;
  const nodeLabels = [...root.querySelectorAll("g.graph-node")]
    .map((group) => ({
      id: group.dataset.id,
      text: group.querySelector("text.node-label")
    }))
    .filter((entry) => entry.text)
    .map((entry) => ({
      id: entry.id,
      box: textBox(entry.text, NODE_CHAR, NODE_FONT)
    }));
  const categoryLabels = [...root.querySelectorAll("text.category-label")].map(
    (text) => ({ id: null, box: textBox(text, CATEGORY_CHAR, CATEGORY_FONT) })
  );
  return [...nodeLabels, ...categoryLabels];
}

function circles(element) {
  return [...element.shadowRoot.querySelectorAll("g.graph-node")].map(
    (group) => {
      const circle = group.querySelector(".node-dot");
      return {
        id: group.dataset.id,
        x: num(circle, "cx"),
        y: num(circle, "cy"),
        r: num(circle, "r")
      };
    }
  );
}

// Node labels that cover another node's circle, and category labels that cover any circle.
function labelsOnOtherNodes(labels, nodes) {
  let hits = 0;
  labels.forEach((label) => {
    nodes.forEach((node) => {
      if (node.id !== label.id && boxHitsCircle(label.box, node)) {
        hits++;
      }
    });
  });
  return hits;
}

// Labels outside the view box once the drawn zoom transform is applied.
function labelsOutsideView(element, labels) {
  const [minX, minY, width, height] = element.shadowRoot
    .querySelector("svg.graph-svg")
    .getAttribute("viewBox")
    .split(" ")
    .map(Number);
  const [, x, y, k] = element.shadowRoot
    .querySelector(".graph-viewport")
    .getAttribute("transform")
    .match(/translate\(([^,]+),([^)]+)\) scale\(([^)]+)\)/)
    .map(Number);
  return labels.filter(({ box }) => {
    const left = box.left * k + x;
    const right = box.right * k + x;
    const top = box.top * k + y;
    const bottom = box.bottom * k + y;
    return (
      left < minX ||
      right > minX + width ||
      top < minY ||
      bottom > minY + height
    );
  }).length;
}

// Layout facts from the engine's own input and output. Only drawn nodes (skills, roles and
// projects) count as nodes. Every node the engine placed counts for the clamp.
function layoutFacts(call) {
  const options = call.args[3];
  const all = call.result.nodes;
  const placed = all.filter((node) => node.kind !== "category");
  let circleOverlaps = 0;
  let clusterGap = Infinity;
  for (let i = 0; i < placed.length; i++) {
    for (let j = i + 1; j < placed.length; j++) {
      const a = placed[i];
      const b = placed[j];
      const gap = Math.hypot(a.x - b.x, a.y - b.y) - a.radius - b.radius;
      if (gap < 0) {
        circleOverlaps++;
      }
      if (a.kind === "skill" && b.kind === "skill" && a.group !== b.group) {
        clusterGap = Math.min(clusterGap, gap);
      }
    }
  }
  const onClamp = all.filter(
    (node) =>
      node.x - node.radius <= 0.5 ||
      node.x + node.radius >= options.width - 0.5 ||
      node.y - node.radius <= 0.5 ||
      node.y + node.radius >= options.height - 0.5
  ).length;
  return {
    nodes: placed.length,
    box: `${options.width}x${options.height}`,
    circleOverlaps,
    clusterGap: Math.round(clusterGap * 10) / 10,
    onClamp
  };
}

let lastCall;

// The centre of the circle through three points.
function circumcentre(a, b, c) {
  const d = 2 * (a.x * (b.y - c.y) + b.x * (c.y - a.y) + c.x * (a.y - b.y));
  const sq = (p) => p.x * p.x + p.y * p.y;
  return {
    x: (sq(a) * (b.y - c.y) + sq(b) * (c.y - a.y) + sq(c) * (a.y - b.y)) / d,
    y: (sq(a) * (c.x - b.x) + sq(b) * (a.x - c.x) + sq(c) * (b.x - a.x)) / d
  };
}

// How far the skills sit inside the ring of roles, projects and certifications, read from the
// circles the template draws. The ring is the circle through the outer nodes. The gap runs from
// a skill's outer edge, evidence ring included (5 units at most), to the near edge of the
// outer nodes.
function ringFacts(call, drawn) {
  const kindOf = new Map(call.result.nodes.map((node) => [node.id, node.kind]));
  const outer = drawn.filter((c) => {
    const kind = kindOf.get(c.id);
    return kind && kind !== "skill";
  });
  const skills = drawn.filter((c) => kindOf.get(c.id) === "skill");
  const centre = circumcentre(
    outer[0],
    outer[Math.floor(outer.length / 2)],
    outer[outer.length - 1]
  );
  const distance = (c) => Math.hypot(c.x - centre.x, c.y - centre.y);
  const ringRadius = Math.min(...outer.map(distance)) - outer[0].r;
  const reach = Math.max(...skills.map((c) => distance(c) + c.r + 5));
  return {
    ringGap: Math.round((ringRadius - reach) * 10) / 10,
    skills: skills.length
  };
}

async function measure({
  withCertifications = true,
  payload = PAYLOAD,
  certifications = CERTIFICATIONS
} = {}) {
  const element = createElement("c-skill-network", { is: SkillNetwork });
  document.body.appendChild(element);
  graphql.emit({
    data: JSON.parse(JSON.stringify(payload)),
    errors: undefined
  });
  getCertificationLinks.emit(
    withCertifications ? JSON.parse(JSON.stringify(certifications)) : []
  );
  await flushPromises();
  element.shadowRoot.querySelector('.view-button[data-view="graph"]').click();
  await flushPromises();

  const rest = visibleLabels(element);
  const nodes = circles(element);
  const result = {
    ...layoutFacts(lastCall),
    ...ringFacts(lastCall, nodes),
    restLabels: rest.length,
    restLabelOverlaps: overlappingPairs(rest),
    restLabelsOnNodes: labelsOnOtherNodes(rest, nodes),
    labelsOutsideView: labelsOutsideView(element, rest),
    hoverOverlapsTotal: 0,
    hoverOverlapsMax: 0,
    hoverLabelsOnNodesTotal: 0
  };

  // Hover each node in turn. Its own label and its neighbours' labels appear.
  for (const group of [
    ...element.shadowRoot.querySelectorAll("g.graph-node")
  ]) {
    const id = group.dataset.id;
    element.shadowRoot
      .querySelector(`g.graph-node[data-id="${id}"]`)
      .dispatchEvent(new CustomEvent("mouseenter"));
    await flushPromises();
    const shown = visibleLabels(element);
    const overlaps = overlappingPairs(shown);
    result.hoverLabelsOnNodesTotal += labelsOnOtherNodes(shown, nodes);
    result.hoverOverlapsTotal += overlaps;
    result.hoverOverlapsMax = Math.max(result.hoverOverlapsMax, overlaps);
    element.shadowRoot
      .querySelector(`g.graph-node[data-id="${id}"]`)
      .dispatchEvent(new CustomEvent("mouseleave"));
    await flushPromises();
  }
  return result;
}

describe("c-skill-network graph spacing on production shaped data", () => {
  let realLayout;
  let d3;

  beforeAll(() => {
    d3 = loadD3();
    realLayout = jest.requireActual("c/graphEngine").layoutGraph;
  });

  beforeEach(() => {
    loadGraphEngine.mockResolvedValue(d3);
    layoutGraph.mockImplementation((...args) => {
      const result = realLayout(...args);
      lastCall = { args, result };
      return result;
    });
  });

  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    jest.clearAllMocks();
  });

  // Before the spacing was tuned (960 by 680, charge -25, padding 2, category ring 0.25, no label nodes):
  // cluster gap 34.9, 28 labels on other nodes, 67 label overlaps over all hovers, 13 at worst.
  // Before the rings were sized by node count and labels were placed (960 by 840, no
  // certifications, 75 nodes): cluster gap 65.8, 9 label overlaps over all hovers, 1 at worst,
  // 61 labels on other nodes over all hovers.
  it("measures the layout the page draws", async () => {
    const result = await measure();

    expect(result).toEqual({
      nodes: 83,
      box: "1248x1248",
      circleOverlaps: 0,
      clusterGap: 43.7,
      ringGap: 80,
      skills: 59,
      onClamp: 0,
      restLabels: 87,
      restLabelOverlaps: 0,
      restLabelsOnNodes: 0,
      labelsOutsideView: 0,
      hoverOverlapsTotal: 0,
      hoverOverlapsMax: 0,
      hoverLabelsOnNodesTotal: 0
    });
  });

  it("places every label clear with no certification to draw", async () => {
    const result = await measure({ withCertifications: false });

    expect(result.nodes).toBe(75);
    expect(result.ringGap).toBeGreaterThanOrEqual(60);
    expect(result.circleOverlaps).toBe(0);
    expect(result.onClamp).toBe(0);
    expect(result.restLabelOverlaps).toBe(0);
    expect(result.restLabelsOnNodes).toBe(0);
    expect(result.labelsOutsideView).toBe(0);
    expect(result.hoverOverlapsTotal).toBe(0);
    expect(result.hoverLabelsOnNodesTotal).toBe(0);
  });

  // The live read has 99 skills. Before the ring was sized from the skill cluster the skills
  // spread to the ring of roles, projects and certifications, so the evidence did not read as
  // being on the outside.
  it("keeps 99 live skills a clear gap inside the ring and every label clear", async () => {
    const result = await measure({
      payload: LIVE_PAYLOAD,
      certifications: LIVE_CERTIFICATIONS
    });

    expect(result.skills).toBe(99);
    expect(result.ringGap).toBeGreaterThanOrEqual(60);
    expect(result.clusterGap).toBeGreaterThanOrEqual(40);
    expect(result.circleOverlaps).toBe(0);
    expect(result.onClamp).toBe(0);
    expect(result.restLabelOverlaps).toBe(0);
    expect(result.restLabelsOnNodes).toBe(0);
    expect(result.labelsOutsideView).toBe(0);
    expect(result.hoverOverlapsTotal).toBe(0);
    expect(result.hoverLabelsOnNodesTotal).toBe(0);
  });

  // The graph box is 740 px wide at an 820 px page and 1180 px at 1440. The labels grow to stay
  // at least 11 px tall, and each must stay beside its own dot with no category label or other
  // label running into it.
  describe.each([740, 1180])("with a %i px graph box", (boxWidth) => {
    let rect;

    beforeEach(() => {
      rect = jest
        .spyOn(HTMLElement.prototype, "getBoundingClientRect")
        .mockImplementation(function () {
          return this.classList && this.classList.contains("graph-view")
            ? { width: boxWidth, height: 600, left: 0, top: 0 }
            : { width: 0, height: 0, left: 0, top: 0 };
        });
    });

    afterEach(() => {
      rect.mockRestore();
    });

    it("keeps category labels apart and every label beside its own dot", async () => {
      const element = createElement("c-skill-network", { is: SkillNetwork });
      document.body.appendChild(element);
      graphql.emit({
        data: JSON.parse(JSON.stringify(LIVE_PAYLOAD)),
        errors: undefined
      });
      getCertificationLinks.emit(
        JSON.parse(JSON.stringify(LIVE_CERTIFICATIONS))
      );
      await flushPromises();
      element.shadowRoot
        .querySelector('.view-button[data-view="graph"]')
        .click();
      await flushPromises();

      const svg = element.shadowRoot.querySelector("svg.graph-svg");
      const scale = Number(
        /--label-scale: ([0-9.]+)/.exec(svg.getAttribute("style"))[1]
      );
      expect(scale).toBeGreaterThan(1);
      const nodeChar = NODE_CHAR * scale;
      const nodeFont = NODE_FONT * scale;
      const nodeLine = LINE_HEIGHT * scale;

      const dots = new Map(circles(element).map((dot) => [dot.id, dot]));
      const labelled = [...element.shadowRoot.querySelectorAll("g.graph-node")]
        .map((group) => ({
          id: group.dataset.id,
          text: group.querySelector("text.node-label")
        }))
        .filter((entry) => entry.text)
        .map((entry) => ({
          id: entry.id,
          box: textBox(entry.text, nodeChar, nodeFont, nodeLine)
        }));
      // Not vacuous: the 25 roles, projects and certifications are all named at rest.
      expect(labelled.length).toBeGreaterThan(40);

      const distance = (box, dot) => {
        const nearX = Math.min(Math.max(dot.x, box.left), box.right);
        const nearY = Math.min(Math.max(dot.y, box.top), box.bottom);
        return Math.hypot(dot.x - nearX, dot.y - nearY);
      };
      const detached = labelled.filter(
        ({ id, box }) => distance(box, dots.get(id)) > 1.5 * nodeFont + 0.5
      );
      expect(detached.map(({ id }) => id)).toEqual([]);

      const categories = [
        ...element.shadowRoot.querySelectorAll("text.category-label")
      ].map((text) => ({
        id: null,
        box: textBox(text, CATEGORY_CHAR * scale, CATEGORY_FONT * scale)
      }));
      expect(categories.length).toBe(11);
      expect(overlappingPairs(categories)).toBe(0);
      // And not touching: each category label keeps a gap of at least 3 units round it.
      const padded = categories.map(({ id, box }) => ({
        id,
        box: {
          left: box.left - 3,
          right: box.right + 3,
          top: box.top - 3,
          bottom: box.bottom + 3
        }
      }));
      expect(overlappingPairs(padded)).toBe(0);
      expect(overlappingPairs([...labelled, ...categories])).toBe(0);
    });
  });
});
