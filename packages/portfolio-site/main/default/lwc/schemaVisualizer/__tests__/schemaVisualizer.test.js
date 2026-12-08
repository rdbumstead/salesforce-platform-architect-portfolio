/**
 * @description       : Unit tests for schemaVisualizer on the Large form factor (the Jest default).
 *                      SchemaService.getSchemaGraph is a mocked wire adapter, c/graphEngine and
 *                      c/analyticsService are virtual mocks.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @Created           : 01/03/2026
 **/
import { createElement } from "@lwc/engine-dom";
import SchemaVisualizer, {
  DIAGRAM_RATIO,
  fitToRatio
} from "c/schemaVisualizer";
import getSchemaGraph from "@salesforce/apex/SchemaService.getSchemaGraph";
import { loadGraphEngine, layoutGraph } from "c/graphEngine";
import { trackEvent } from "c/analyticsService";
import { jumpTo } from "c/sectionJump";

jest.mock(
  "@salesforce/apex/SchemaService.getSchemaGraph",
  () => {
    const { createApexTestWireAdapter } = require("@salesforce/sfdx-lwc-jest");
    return { default: createApexTestWireAdapter(jest.fn()) };
  },
  { virtual: true }
);

jest.mock(
  "c/graphEngine",
  () => ({
    loadGraphEngine: jest.fn(),
    layoutGraph: jest.fn(),
    boundsOf: jest.requireActual("c/graphEngine").boundsOf
  }),
  { virtual: true }
);

jest.mock(
  "c/motionPreference",
  () => ({ scrollBehavior: jest.fn(() => "auto") }),
  { virtual: true }
);

jest.mock(
  "c/analyticsService",
  () => ({
    trackEvent: jest.fn(),
    EVENTS: {
      ERD_SCOPE_CHANGED: "erd_scope_changed",
      ERD_NODE_SELECTED: "erd_node_selected"
    }
  }),
  { virtual: true }
);

const PAYLOAD = require("./data/schemaGraph.json");

// Three objects and three reference fields. Account.ParentId points at Account itself,
// so it is listed but not drawn.
// Account.ParentId is a platform self lookup: not drawn and not listed.
const EXPECTED = {
  nodes: 3,
  edges: 3,
  listedEdges: 2,
  drawnEdges: 2,
  masterDetail: 1
};

const FAKE_D3 = { forceSimulation: jest.fn() };

function placedLayout(d3, nodes, edges) {
  const placed = nodes.map((node, index) => ({
    ...node,
    x: 200 + index * 250,
    y: 300
  }));
  const byId = new Map(placed.map((node) => [node.id, node]));
  return {
    nodes: placed,
    edges: edges.map((edge) => ({
      ...edge,
      x1: byId.get(edge.source).x,
      y1: byId.get(edge.source).y,
      x2: byId.get(edge.target).x,
      y2: byId.get(edge.target).y
    }))
  };
}

async function flushPromises() {
  for (let i = 0; i < 5; i++) {
    await Promise.resolve();
  }
}

function mount(props = {}) {
  const element = createElement("c-schema-visualizer", {
    is: SchemaVisualizer
  });
  Object.assign(element, props);
  document.body.appendChild(element);
  return element;
}

function qa(element, selector) {
  return element.shadowRoot.querySelectorAll(selector);
}

function q(element, selector) {
  return element.shadowRoot.querySelector(selector);
}

describe("c-schema-visualizer", () => {
  beforeEach(() => {
    loadGraphEngine.mockResolvedValue(FAKE_D3);
    layoutGraph.mockImplementation(placedLayout);
  });

  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    jest.clearAllMocks();
  });

  it("places View source with the schemaVisualizer key last in the title row", async () => {
    const element = mount();
    await flushPromises();

    const row = q(element, ".erd-title-row");
    expect(row.firstElementChild.tagName).toBe("H2");
    expect(row.lastElementChild.tagName).toBe("C-VIEW-SOURCE");
    expect(row.lastElementChild.sourceKey).toBe("schemaVisualizer");
  });

  it("asks for the employerHub scope by default and shows a loading line", async () => {
    const element = mount();
    await flushPromises();

    expect(getSchemaGraph.getLastConfig()).toEqual({ scope: "employerHub" });
    expect(q(element, ".status").textContent).toContain("Loading");
  });

  it("asks for the scope set in the builder", async () => {
    mount({ scope: "portfolio" });
    await flushPromises();

    expect(getSchemaGraph.getLastConfig()).toEqual({ scope: "portfolio" });
  });

  it("puts every node and every edge but the platform self lookups in the list, with the caption", async () => {
    const element = mount();
    getSchemaGraph.emit(PAYLOAD);
    await flushPromises();

    expect(qa(element, ".object-item")).toHaveLength(EXPECTED.nodes);
    expect(qa(element, ".relationship")).toHaveLength(EXPECTED.listedEdges);
    expect(q(element, ".caption").textContent).toBe(
      "3 objects, described in 142 ms of server CPU"
    );
    const texts = Array.from(qa(element, ".relationship")).map(
      (item) => item.textContent
    );
    expect(texts).toContain(
      "Partner_Engagement__c: master-detail to EH_Partner_Engagement__c"
    );
    expect(texts).toContain("Account__c: lookup to Account");
    expect(texts.join(" ")).not.toContain("ParentId");
  });

  it("leaves out only the MasterRecordId and ParentId self lookups", async () => {
    const element = mount();
    const payload = JSON.parse(JSON.stringify(PAYLOAD));
    payload.edges.push(
      {
        fromObject: "Account",
        toObject: "Account",
        field: "MasterRecordId",
        kind: "lookup"
      },
      {
        fromObject: "Account",
        toObject: "Account",
        field: "Reports_To__c",
        kind: "lookup"
      },
      {
        fromObject: "EH_Partner_Engagement__c",
        toObject: "Account",
        field: "ParentId",
        kind: "lookup"
      }
    );
    getSchemaGraph.emit(payload);
    await flushPromises();

    const texts = Array.from(qa(element, ".relationship")).map(
      (item) => item.textContent
    );
    expect(texts).toContain("Reports_To__c: lookup to Account");
    expect(texts).toContain("ParentId: lookup to Account");
    expect(texts.join(" ")).not.toContain("MasterRecordId");
    expect(texts).toHaveLength(EXPECTED.listedEdges + 2);
  });

  it("loads the engine on desktop and draws every node and each edge with length", async () => {
    const element = mount();
    getSchemaGraph.emit(PAYLOAD);
    await flushPromises();

    expect(loadGraphEngine).toHaveBeenCalledTimes(1);
    const [, nodes, edges, options] = layoutGraph.mock.calls[0];
    expect(nodes).toHaveLength(EXPECTED.nodes);
    expect(edges).toHaveLength(EXPECTED.drawnEdges);
    // The layout runs squeezed sideways by 2.2 and is stretched back to the 960 by 720 view.
    expect(options).toEqual(
      expect.objectContaining({ width: 960 / 2.2, height: 720 })
    );
    expect(qa(element, "g.node")).toHaveLength(EXPECTED.nodes);
    expect(qa(element, "g.edge")).toHaveLength(EXPECTED.drawnEdges);
    expect(qa(element, "g.edge_master")).toHaveLength(EXPECTED.masterDetail);
    expect(qa(element, "g.edge_lookup")).toHaveLength(
      EXPECTED.drawnEdges - EXPECTED.masterDetail
    );
    expect(qa(element, "g.edge .edge-dot")).toHaveLength(EXPECTED.masterDetail);
    expect(q(element, ".object-list").className).toContain(
      "object-list_assistive"
    );
  });

  it("lists the fields of a node when it is clicked and tracks the selection", async () => {
    const element = mount();
    getSchemaGraph.emit(PAYLOAD);
    await flushPromises();

    // jsdom gives SVG elements no click(), so the event is dispatched.
    q(element, 'g.node[data-api="EH_Partner_Engagement__c"]').dispatchEvent(
      new CustomEvent("click")
    );
    await flushPromises();

    expect(q(element, ".panel-title").textContent).toBe(
      "Partner Engagement (EH_Partner_Engagement__c)"
    );
    const rows = qa(element, ".field-row");
    expect(rows).toHaveLength(3);
    expect(rows[0].textContent).toContain("Account__c");
    expect(rows[0].textContent).toContain("REFERENCE");
    expect(rows[0].textContent).toContain("Account");
    expect(rows[1].textContent).toContain("STRING, required");
    expect(trackEvent).toHaveBeenCalledWith("erd_node_selected", {
      object: "EH_Partner_Engagement__c"
    });
    expect(
      q(element, 'g.node[data-api="EH_Partner_Engagement__c"]').getAttribute(
        "aria-pressed"
      )
    ).toBe("true");

    q(element, ".panel-close").click();
    await flushPromises();
    expect(q(element, ".panel")).toBeNull();
  });

  it("selects a node from the keyboard", async () => {
    const element = mount();
    getSchemaGraph.emit(PAYLOAD);
    await flushPromises();

    q(element, 'g.node[data-api="Account"]').dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter" })
    );
    await flushPromises();

    expect(q(element, ".panel-title").textContent).toBe("Account");
  });

  it("shows the API name beside a label that differs from it", async () => {
    const element = mount();
    getSchemaGraph.emit(PAYLOAD);
    await flushPromises();

    q(element, 'g.node[data-api="EH_Job_Posting__c"]').dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter" })
    );
    await flushPromises();

    expect(q(element, ".panel-title").textContent).toBe(
      "Job Posting (EH_Job_Posting__c)"
    );
  });

  it("selects a node from the list", async () => {
    const element = mount();
    getSchemaGraph.emit(PAYLOAD);
    await flushPromises();

    q(element, '.object-button[data-api="EH_Job_Posting__c"]').click();
    await flushPromises();

    expect(qa(element, ".field-row")).toHaveLength(2);
  });

  it("rewires with the other scope when the toggle is pressed and tracks it", async () => {
    const element = mount();
    getSchemaGraph.emit(PAYLOAD);
    await flushPromises();

    const portfolio = q(element, '.scope-button[data-scope="portfolio"]');
    expect(portfolio.getAttribute("aria-pressed")).toBe("false");
    portfolio.click();
    await flushPromises();

    expect(getSchemaGraph.getLastConfig()).toEqual({ scope: "portfolio" });
    expect(trackEvent).toHaveBeenCalledWith("erd_scope_changed", {
      scope: "portfolio"
    });
    expect(
      q(element, '.scope-button[data-scope="portfolio"]').getAttribute(
        "aria-pressed"
      )
    ).toBe("true");

    q(element, '.scope-button[data-scope="portfolio"]').click();
    await flushPromises();
    expect(trackEvent).toHaveBeenCalledTimes(1);
  });

  it("keeps the caption line, the diagram box and the legend in place while the data loads", async () => {
    const element = mount();
    await flushPromises();

    const reserve = q(element, '[data-id="diagram-reserve"]');
    expect(reserve).not.toBeNull();
    expect(reserve.querySelector("p.caption").textContent).toBe(
      "Loading the data model."
    );
    expect(reserve.querySelector(".diagram")).not.toBeNull();
    expect(reserve.querySelector(".legend").getAttribute("aria-hidden")).toBe(
      "true"
    );
    expect(q(element, ".diagram-svg")).toBeNull();
  });

  it("keeps the diagram box in the page while the other scope loads", async () => {
    const element = mount();
    getSchemaGraph.emit(PAYLOAD);
    await flushPromises();
    expect(q(element, ".diagram-svg")).not.toBeNull();

    q(element, '.scope-button[data-scope="portfolio"]').click();
    await flushPromises();

    expect(q(element, '[data-id="diagram-reserve"] .diagram')).not.toBeNull();
    expect(qa(element, ".diagram")).toHaveLength(1);

    getSchemaGraph.emit(PAYLOAD);
    await flushPromises();
    expect(q(element, '[data-id="diagram-reserve"]')).toBeNull();
    expect(q(element, ".diagram .diagram-svg")).not.toBeNull();
  });

  it("shows the list when the engine fails to load", async () => {
    loadGraphEngine.mockRejectedValue(new Error("blocked"));
    const element = mount();
    getSchemaGraph.emit(PAYLOAD);
    await flushPromises();

    expect(q(element, ".diagram")).toBeNull();
    expect(q(element, ".status_error").textContent).toContain(
      "object list is shown instead"
    );
    expect(q(element, ".object-list").className).not.toContain(
      "object-list_assistive"
    );
    expect(qa(element, ".object-item")).toHaveLength(EXPECTED.nodes);
  });

  it("shows a plain error when the wire errors", async () => {
    const element = mount();
    getSchemaGraph.error();
    await flushPromises();

    expect(q(element, ".status_error").textContent).toBe(
      "The data model could not be loaded."
    );
    expect(q(element, ".object-list")).toBeNull();
    expect(loadGraphEngine).not.toHaveBeenCalled();
  });

  it("never requests the engine on a narrow viewport", async () => {
    const original = window.matchMedia;
    window.matchMedia = jest.fn(() => ({ matches: true }));
    try {
      const element = mount();
      getSchemaGraph.emit(PAYLOAD);
      await flushPromises();

      expect(window.matchMedia).toHaveBeenCalledWith("(max-width: 767px)");
      expect(loadGraphEngine).not.toHaveBeenCalled();
      expect(q(element, ".diagram")).toBeNull();
      expect(qa(element, ".object-item")).toHaveLength(EXPECTED.nodes);
    } finally {
      window.matchMedia = original;
    }
  });

  it("says so when the scope has no objects", async () => {
    const element = mount();
    getSchemaGraph.emit({ ...PAYLOAD, nodes: [], edges: [], objectCount: 0 });
    await flushPromises();

    expect(q(element, ".status").textContent).toBe(
      "No objects to show for this scope."
    );
  });
});

describe("c-schema-visualizer type scale", () => {
  const { readFileSync } = require("fs");
  const { join } = require("path");
  const css = readFileSync(
    join(__dirname, "..", "schemaVisualizer.css"),
    "utf8"
  );

  it("sets the caption in the body face, not the code face", () => {
    const rule = css.match(/\.caption \{[^}]*\}/)[0];
    expect(rule).not.toMatch(/font-mono/);
  });

  it("sets the box title at the section size and its h3 titles at the panel size", () => {
    expect(css.match(/\.erd-title \{[^}]*\}/)[0]).toMatch(
      /font-size:\s*var\(--pf-font-section, 32px\)/
    );
    expect(css).toMatch(
      /max-width: 767\.98px\) \{\s*\.erd-title \{\s*font-size:\s*var\(--pf-font-section-sm, 26px\)/
    );
    ["panel-title", "list-title"].forEach((name) => {
      expect(css.match(new RegExp(`\\.${name} \\{[^}]*\\}`))[0]).toMatch(
        /font-size:\s*var\(--pf-font-panel, 20px\)/
      );
    });
  });

  it("marks data-model and answers a section jump by scrolling to and focusing it", () => {
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = jest.fn();
    try {
      const element = mount();
      const section = element.shadowRoot.querySelector(
        '[data-section="data-model"]'
      );
      expect(section).not.toBeNull();
      jumpTo("data-model");
      expect(Element.prototype.scrollIntoView).toHaveBeenCalledTimes(1);
      expect(element.shadowRoot.activeElement).toBe(section);
      document.body.removeChild(element);
      jumpTo("data-model");
      expect(Element.prototype.scrollIntoView).toHaveBeenCalledTimes(1);
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });

  it("reserves the diagram height at the ratio the picture is drawn at, in every rule", () => {
    const plain = css.replace(/\/\*[\s\S]*?\*\//g, "");
    // Every rule in the file, media query bodies included, as selector and declarations.
    const rules = [...plain.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({
      selector: m[1].trim(),
      body: m[2]
    }));
    const ratios = [...plain.matchAll(/aspect-ratio:\s*([^;}]+)/g)].map((m) =>
      m[1].trim()
    );
    expect(ratios.length).toBeGreaterThan(0);
    ratios.forEach((value) => {
      const [across, down] = value.split("/").map((part) => Number(part));
      expect(across / down).toBeCloseTo(DIAGRAM_RATIO, 6);
    });
    const boxRules = rules.filter((rule) =>
      /\.diagram(?![\w-])/.test(rule.selector)
    );
    expect(boxRules.length).toBeGreaterThan(0);
    boxRules.forEach((rule) => {
      // Nothing may set the box height another way, or switch the ratio to the border box.
      expect(rule.body).not.toMatch(/(^|[\s;])(max-)?height\s*:/);
      expect(rule.body).not.toMatch(/box-sizing:\s*border-box/);
    });
    const main = boxRules.find((rule) => rule.selector === ".diagram");
    // The ratio holds the content box, which is the width the picture is drawn at.
    expect(main.body).toMatch(/box-sizing:\s*content-box/);
    expect(main.body).toMatch(/aspect-ratio/);
  });
});

describe("c-schema-visualizer picture ratio", () => {
  beforeEach(() => {
    loadGraphEngine.mockResolvedValue(FAKE_D3);
  });

  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    jest.clearAllMocks();
  });

  it("grows a wide view box downwards about its centre", () => {
    const fitted = fitToRatio(
      { left: 58.2, top: 116.2, width: 816.9, height: 475.8 },
      DIAGRAM_RATIO
    );
    expect(fitted.width).toBeCloseTo(816.9, 6);
    expect(fitted.left).toBeCloseTo(58.2, 6);
    expect(fitted.width / fitted.height).toBeCloseTo(DIAGRAM_RATIO, 6);
    expect(fitted.top + fitted.height / 2).toBeCloseTo(116.2 + 475.8 / 2, 6);
  });

  it("grows a tall view box sideways about its centre", () => {
    const fitted = fitToRatio(
      { left: -14, top: 73.5, width: 988, height: 654.5 },
      DIAGRAM_RATIO
    );
    expect(fitted.height).toBeCloseTo(654.5, 6);
    expect(fitted.top).toBeCloseTo(73.5, 6);
    expect(fitted.width / fitted.height).toBeCloseTo(DIAGRAM_RATIO, 6);
    expect(fitted.left + fitted.width / 2).toBeCloseTo(-14 + 988 / 2, 6);
  });

  it("leaves a view box already at the ratio as it is", () => {
    const view = { left: 0, top: 0, width: 800, height: 500 };
    expect(fitToRatio(view, DIAGRAM_RATIO)).toEqual(view);
  });

  it.each([
    ["one object far from the rest", [[0, 0]]],
    [
      "a wide row of objects",
      [
        [100, 300],
        [400, 300],
        [700, 300],
        [1000, 300],
        [1300, 300]
      ]
    ],
    [
      "a tall column of objects",
      [
        [400, 50],
        [400, 250],
        [400, 450],
        [400, 650],
        [400, 850]
      ]
    ]
  ])(
    "draws %s at the reserved ratio with every box inside the view",
    async (_name, positions) => {
      const nodes = positions.map((_position, index) => ({
        apiName: `Object_${index}__c`,
        label: `Object ${index}`,
        fieldCount: 3,
        isCustom: true
      }));
      layoutGraph.mockReturnValue({
        // The script stretches x by its layout factor, so hand it x already squeezed.
        nodes: positions.map(([x, y], index) => ({
          id: `Object_${index}__c`,
          x: x / 2.2,
          y
        })),
        edges: []
      });
      const element = createElement("c-schema-visualizer", {
        is: SchemaVisualizer
      });
      document.body.appendChild(element);
      getSchemaGraph.emit({
        scope: "employerHub",
        objectCount: nodes.length,
        cpuMs: 4,
        nodes,
        edges: []
      });
      await flushPromises();
      await flushPromises();
      const svg = element.shadowRoot.querySelector("svg.diagram-svg");
      const [left, top, width, height] = svg
        .getAttribute("viewBox")
        .split(" ")
        .map(Number);
      expect(width / height).toBeCloseTo(DIAGRAM_RATIO, 2);
      expect(element.shadowRoot.querySelectorAll("g.node rect")).toHaveLength(
        positions.length
      );
      element.shadowRoot.querySelectorAll("g.node rect").forEach((rect) => {
        const x = Number(rect.getAttribute("x"));
        const y = Number(rect.getAttribute("y"));
        expect(x).toBeGreaterThanOrEqual(left);
        expect(y).toBeGreaterThanOrEqual(top);
        expect(x + Number(rect.getAttribute("width"))).toBeLessThanOrEqual(
          left + width
        );
        expect(y + Number(rect.getAttribute("height"))).toBeLessThanOrEqual(
          top + height
        );
      });
    }
  );
});
