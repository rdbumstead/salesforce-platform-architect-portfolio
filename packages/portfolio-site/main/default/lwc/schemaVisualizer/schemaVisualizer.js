/**
 * @description       : Live ERD. Reads SchemaService for one
 *                      scope, or for just the objects named in the objects property, lays the objects out with the site graph engine and draws them as SVG from
 *                      this template. The engine loads only on desktop and tablet, and only once the
 *                      component is on screen. Phones and narrow viewports get the object list as the
 *                      visible view and never request the engine. The list mirrors every node and edge
 *                      in every mode (SAS App. G shadow structure), apart from the platform self
 *                      lookups MasterRecordId and ParentId, which say nothing about the design. The
 *                      view box is fitted to the drawn boxes and then grown to the fixed ratio
 *                      the CSS reserves, so the picture fills its box and never runs out of it.
 *                      A failed read keeps that box with its alert inside, and a click on the
 *                      pressed scope reads it again. A button in the object list moves focus to
 *                      the field table's heading, and Close returns focus to the list button or
 *                      diagram box that opened the table.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @trailhead         : https://www.salesforce.com/trailblazer/rbumstead
 * @Created           : 12/26/2025
 **/
import { LightningElement, api, wire } from "lwc";
import FORM_FACTOR from "@salesforce/client/formFactor";
import getSchemaGraph from "@salesforce/apex/SchemaService.getSchemaGraph";
import getObjectGraph from "@salesforce/apex/SchemaService.getObjectGraph";
import { boundsOf, loadGraphEngine, layoutGraph } from "c/graphEngine";
import { trackEvent, EVENTS } from "c/analyticsService";
import { onSectionJump, revealSection } from "c/sectionJump";

export const SCOPES = Object.freeze([
  { value: "employerHub", label: "Employer Hub" },
  { value: "portfolio", label: "Portfolio" }
]);
const DEFAULT_SCOPE = "employerHub";
const EMPLOYER_HUB_PREFIX = "eh_";
const NARROW_VIEWPORT_QUERY = "(max-width: 767px)";
const KIND_MASTER_DETAIL = "masterDetail";
const LOADING_TEXT = "Loading the data model.";

// Diagram geometry, in viewBox units. The SVG scales to its container.
export const VIEW_WIDTH = 960;
export const VIEW_HEIGHT = 720;
const NODE_WIDTH = 156;
const NODE_HEIGHT = 48;
// The boxes are about three times wider than they are tall, and the engine keeps round nodes
// apart. So the layout runs in a space squeezed sideways by LAYOUT_STRETCH and is stretched
// back afterwards: each round node becomes an oval that fits a box with room to spare. The
// radius keeps every box inside the view, the padding sets the space between boxes. Tuned on
// both production scopes (layoutSpacing.test.js measures it).
const LAYOUT_STRETCH = 2.2;
const LAYOUT_RADIUS = 40;
const LAYOUT_PADDING = 16;
const LABEL_MAX = 20;
const DOT_RADIUS = 5;
// Space kept round the drawn boxes when the view box is fitted to them, and the narrowest
// fitted view box, so a small diagram is not drawn more than a quarter larger than before.
const FIT_MARGIN = 24;
const MIN_FIT_WIDTH = 768;
// Width over height of the drawn picture, whatever the layout. The CSS reserves the diagram box
// at the same ratio (aspect-ratio: 8 / 5 on .diagram) before the picture is drawn, and the view
// box is widened or deepened to this ratio round the drawn boxes, so the picture always fills
// that box exactly. Every node and line stays inside it, and the page does not move when the
// picture arrives or the scope changes.
export const DIAGRAM_RATIO = 8 / 5;

/**
 * Grows a view box about its centre until its width over height is the given ratio. It only
 * adds room, so everything inside the box before stays inside it after.
 * @param {{left: number, top: number, width: number, height: number}} view the view box
 * @param {number} ratio the width over height to reach
 * @returns {{left: number, top: number, width: number, height: number}} the grown view box
 */
export function fitToRatio(view, ratio) {
  let { left, top, width, height } = view;
  if (width / height > ratio) {
    const grown = width / ratio;
    top -= (grown - height) / 2;
    height = grown;
  } else {
    const grown = height * ratio;
    left -= (grown - width) / 2;
    width = grown;
  }
  return { left, top, width, height };
}

// Platform self lookups on standard objects, left out of the list.
const PLATFORM_SELF_LOOKUPS = Object.freeze(["MasterRecordId", "ParentId"]);

function isPlatformSelfLookup(edge) {
  return (
    edge.fromObject === edge.toObject &&
    PLATFORM_SELF_LOOKUPS.includes(edge.field)
  );
}

function isScope(value) {
  return SCOPES.some((scope) => scope.value === value);
}

/**
 * Turns the objects property into a clean list of API names. It takes a comma separated
 * string or an array. Blanks and repeats are dropped and the order is kept.
 * @param {string|string[]} value the property value
 * @returns {string[]} the API names, empty when there are none
 */
export function parseObjectNames(value) {
  let parts = [];
  if (Array.isArray(value)) {
    parts = value;
  } else if (typeof value === "string") {
    parts = value.split(",");
  }
  const names = [];
  parts.forEach((part) => {
    const name = typeof part === "string" ? part.trim() : "";
    if (name && !names.includes(name)) {
      names.push(name);
    }
  });
  return names;
}

function shorten(text) {
  const value = text || "";
  return value.length > LABEL_MAX ? `${value.slice(0, LABEL_MAX - 1)}…` : value;
}

// Where the line from a box centre towards (dx, dy) leaves the box.
function boxEdge(x, y, dx, dy) {
  const scaleX = dx === 0 ? Infinity : NODE_WIDTH / 2 / Math.abs(dx);
  const scaleY = dy === 0 ? Infinity : NODE_HEIGHT / 2 / Math.abs(dy);
  const scale = Math.min(scaleX, scaleY);
  if (!Number.isFinite(scale)) {
    return { x, y };
  }
  return { x: x + dx * scale, y: y + dy * scale };
}

/**
 * Names an object for a heading or a list line: its label, with the API name in brackets only
 * when the two differ, so a standard object such as Account does not read "Account (Account)".
 * @param {{label: string, apiName: string}} node the schema node
 * @returns {string} the name to show
 */
function objectName(node) {
  return node.label === node.apiName
    ? node.label
    : `${node.label} (${node.apiName})`;
}

function kindLabel(kind) {
  return kind === KIND_MASTER_DETAIL ? "master-detail" : "lookup";
}

export default class SchemaVisualizer extends LightningElement {
  activeScope = DEFAULT_SCOPE;
  graph;
  isLoading = true;
  errorMessage;
  engineErrorMessage;
  selectedApiName;
  diagram;
  isSmall = false;

  scopeValue = DEFAULT_SCOPE;
  objectList = [];
  highlightList = [];
  d3;
  observer;
  watchedContainer;
  engineRequested = false;
  disconnected = false;

  /** ERD scope, employerHub (default) or portfolio. Anything else falls back to the default. */
  @api
  get scope() {
    return this.scopeValue;
  }
  set scope(value) {
    this.scopeValue = isScope(value) ? value : DEFAULT_SCOPE;
    this.activeScope = this.scopeValue;
  }

  /**
   * API names of the objects to draw, as a comma separated string or an array. With at least
   * one name the component draws just those objects and hides the scope toggle. Empty means
   * the whole scope, as before.
   */
  @api
  get objects() {
    return this.objectList.join(",");
  }
  set objects(value) {
    const next = parseObjectNames(value);
    if (next.join(",") === this.objectList.join(",")) {
      return;
    }
    this.objectList = next;
    this.selectedApiName = undefined;
    this.graph = undefined;
    this.diagram = undefined;
    this.errorMessage = undefined;
    this.isLoading = true;
  }

  /**
   * API names of the objects a section reads, as a comma separated string or an array. With
   * at least one name the component draws the whole data model those objects belong to and
   * highlights them, so a section with one object still shows how it connects. Ignored when
   * objects is set.
   */
  @api
  get highlight() {
    return this.highlightList.join(",");
  }
  set highlight(value) {
    const next = parseObjectNames(value);
    if (next.join(",") === this.highlightList.join(",")) {
      return;
    }
    this.highlightList = next;
    this.selectedApiName = undefined;
    this.diagram = undefined;
  }

  _offSectionJump;

  connectedCallback() {
    this.disconnected = false;
    this._offSectionJump = onSectionJump((section) =>
      revealSection(this.template, section)
    );
    this.isSmall = FORM_FACTOR === "Small" || this.isNarrowViewport();
  }

  disconnectedCallback() {
    this.disconnected = true;
    if (this._offSectionJump) {
      this._offSectionJump();
      this._offSectionJump = undefined;
    }
    this.stopWatching();
    this.engineRequested = false;
  }

  stopWatching() {
    if (this.observer) {
      this.observer.disconnect();
      this.observer = undefined;
    }
    this.watchedContainer = undefined;
  }

  get hasObjects() {
    return this.objectList.length > 0;
  }

  get hasHighlight() {
    return !this.hasObjects && this.highlightList.length > 0;
  }

  get isSectionView() {
    return this.hasObjects || this.hasHighlight;
  }

  // The scope the highlighted objects live in: Employer Hub when every one is an EH_ object,
  // the portfolio otherwise.
  get highlightScope() {
    return this.highlightList.every((name) =>
      name.toLowerCase().startsWith(EMPLOYER_HUB_PREFIX)
    )
      ? "employerHub"
      : "portfolio";
  }

  get highlightNames() {
    return new Set(this.highlightList.map((name) => name.toLowerCase()));
  }

  isHighlighted(apiName) {
    return (
      this.hasHighlight &&
      this.highlightNames.has((apiName || "").toLowerCase())
    );
  }

  // A wire whose parameter is undefined does not fire, so exactly one of these two is set.
  get scopeParam() {
    if (this.hasObjects) {
      return undefined;
    }
    return this.hasHighlight ? this.highlightScope : this.activeScope;
  }

  get objectsParam() {
    return this.hasObjects ? this.objectList : undefined;
  }

  get showScopeToggle() {
    return !this.isSectionView;
  }

  get title() {
    return this.isSectionView ? "This section's data model" : "Data model";
  }

  // A phone opened from a section's marker lists the section's objects and their direct
  // neighbours.
  get isPhoneSectionList() {
    return this.isSmall && this.hasHighlight;
  }

  // Only a section marker's dialog sets a highlight, and that dialog already carries the
  // heading, so it is not drawn twice on any screen.
  get showTitle() {
    return !this.hasHighlight;
  }

  // The API names of the highlighted objects and every object one link away from them, in
  // either direction. Platform self lookups such as CreatedBy do not count as links.
  get listedNames() {
    const listed = new Set(
      this.nodes
        .filter((node) => this.isHighlighted(node.apiName))
        .map((node) => node.apiName)
    );
    this.edges.forEach((edge) => {
      if (isPlatformSelfLookup(edge)) {
        return;
      }
      if (this.isHighlighted(edge.fromObject)) {
        listed.add(edge.toObject);
      }
      if (this.isHighlighted(edge.toObject)) {
        listed.add(edge.fromObject);
      }
    });
    return listed;
  }

  get emptyMessage() {
    return this.isSectionView
      ? "No objects to show for this section."
      : "No objects to show for this scope.";
  }

  isNarrowViewport() {
    return (
      typeof window.matchMedia === "function" &&
      window.matchMedia(NARROW_VIEWPORT_QUERY).matches
    );
  }

  @wire(getSchemaGraph, { scope: "$scopeParam" })
  wiredGraph(result) {
    this.receiveGraph(result);
  }

  @wire(getObjectGraph, { objectNames: "$objectsParam" })
  wiredObjectGraph(result) {
    this.receiveGraph(result);
  }

  receiveGraph({ data, error }) {
    if (error) {
      this.isLoading = false;
      this.graph = undefined;
      this.diagram = undefined;
      this.errorMessage = "The data model could not be loaded.";
      return;
    }
    if (!data) {
      return;
    }
    this.graph = data;
    this.errorMessage = undefined;
    this.isLoading = false;
    this.diagram = undefined;
    this.drawDiagram();
  }

  renderedCallback() {
    if (this.focusPanel) {
      this.focusPanel = false;
      this.focusPanelTitle();
    }
    if (!this.showDiagram || this.engineRequested) {
      return;
    }
    const container = this.template.querySelector(".diagram");
    // The container is rebuilt when the graph reloads, so a watch on a removed one is replaced.
    if (container && container !== this.watchedContainer) {
      this.stopWatching();
      this.watchedContainer = container;
      this.whenVisible(container, () => {
        this.engineRequested = true;
        this.startEngine();
      });
    }
  }

  // Waits until the diagram is in view, so the engine never competes with the page's first
  // paint. A diagram that is already on screen, as in a dialog that has just opened, starts
  // at once because the observer reports it on its first look. Without IntersectionObserver
  // it starts after the first render.
  whenVisible(container, callback) {
    if (typeof window.IntersectionObserver !== "function") {
      callback();
      return;
    }
    this.observer = new window.IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        this.observer.disconnect();
        this.observer = undefined;
        callback();
      }
    });
    this.observer.observe(container);
  }

  startEngine() {
    return loadGraphEngine(this)
      .then((d3) => {
        if (this.disconnected) {
          return;
        }
        this.d3 = d3;
        this.drawDiagram();
      })
      .catch(() => {
        this.engineErrorMessage =
          "The diagram could not load, so the object list is shown instead.";
      });
  }

  drawDiagram() {
    if (!this.d3 || !this.graph) {
      return;
    }
    const nodes = this.nodes.map((node) => ({
      id: node.apiName,
      group: node.isCustom ? "custom" : "standard",
      radius: LAYOUT_RADIUS
    }));
    // A self reference (Account.ParentId) has no length to draw. It stays in the list.
    const edges = this.edges
      .filter((edge) => edge.fromObject !== edge.toObject)
      .map((edge) => ({
        source: edge.fromObject,
        target: edge.toObject,
        kind: edge.kind,
        field: edge.field
      }));
    try {
      const squeezed = layoutGraph(this.d3, nodes, edges, {
        width: VIEW_WIDTH / LAYOUT_STRETCH,
        height: VIEW_HEIGHT,
        linkDistance: 140,
        charge: -450,
        anchorStrength: 0.1,
        padding: LAYOUT_PADDING
      });
      this.diagram = {
        nodes: squeezed.nodes.map((node) => ({
          ...node,
          x: node.x * LAYOUT_STRETCH
        })),
        edges: squeezed.edges.map((edge) => ({
          ...edge,
          x1: edge.x1 * LAYOUT_STRETCH,
          x2: edge.x2 * LAYOUT_STRETCH
        }))
      };
    } catch {
      this.engineErrorMessage =
        "The diagram could not be drawn, so the object list is shown instead.";
    }
  }

  get scopeButtons() {
    return SCOPES.map((scope) => {
      const pressed = scope.value === this.activeScope;
      return {
        ...scope,
        pressed: pressed ? "true" : "false",
        className: "nc-toggle scope-button"
      };
    });
  }

  handleScopeClick(event) {
    const scope = event.currentTarget.dataset.scope;
    if (!isScope(scope)) {
      return;
    }
    // The pressed scope does nothing, unless its read failed. Then a click reads it again.
    if (scope === this.activeScope) {
      if (this.hasError) {
        this.retryRead();
      }
      return;
    }
    this.activeScope = scope;
    this.selectedApiName = undefined;
    this.diagram = undefined;
    this.isLoading = true;
    trackEvent(EVENTS.ERD_SCOPE_CHANGED, { scope });
  }

  // Reads the shown scope again after a failed read. The wire keeps its failed result for the
  // same parameters, so the read is a direct call. An answer that comes back after the visitor
  // has moved to the other scope is dropped.
  retryRead() {
    const scope = this.scopeParam;
    if (!scope) {
      return;
    }
    this.errorMessage = undefined;
    this.isLoading = true;
    getSchemaGraph({ scope }).then(
      (data) => {
        if (this.scopeParam === scope) {
          this.receiveGraph(data ? { data } : { error: true });
        }
      },
      (error) => {
        if (this.scopeParam === scope) {
          this.receiveGraph({ error: error || true });
        }
      }
    );
  }

  handleNodeClick(event) {
    this.panelOpener = event.currentTarget;
    this.selectNode(event.currentTarget.dataset.api);
  }

  handleNodeKeydown(event) {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      this.panelOpener = event.currentTarget;
      this.selectNode(event.currentTarget.dataset.api);
    }
  }

  /**
   * A button in the object list opens the field table, which is drawn above the list. Focus
   * moves to the table's heading so a screen reader says what opened and where, and Close
   * brings it back to this button. A diagram box reports its pressed state instead and keeps
   * focus, because the table follows the diagram.
   * @param {MouseEvent} event the click on an object list button
   */
  handleListClick(event) {
    const apiName = event.currentTarget.dataset.api;
    this.panelOpener = event.currentTarget;
    if (apiName && apiName === this.selectedApiName) {
      this.focusPanelTitle();
      return;
    }
    this.focusPanel = true;
    this.selectNode(apiName);
  }

  focusPanelTitle() {
    const title = this.template.querySelector('[data-id="panel-title"]');
    if (title) {
      title.focus();
    }
  }

  selectNode(apiName) {
    if (!apiName) {
      return;
    }
    this.selectedApiName = apiName;
    trackEvent(EVENTS.ERD_NODE_SELECTED, { object: apiName });
  }

  // Close removes the button that has focus, so focus goes back to what opened the table.
  handleClosePanel() {
    this.selectedApiName = undefined;
    const opener = this.panelOpener;
    this.panelOpener = undefined;
    if (opener && opener.isConnected && typeof opener.focus === "function") {
      opener.focus();
    }
  }

  get nodes() {
    return this.graph && Array.isArray(this.graph.nodes)
      ? this.graph.nodes
      : [];
  }

  get edges() {
    return this.graph && Array.isArray(this.graph.edges)
      ? this.graph.edges
      : [];
  }

  get hasNodes() {
    return this.nodes.length > 0;
  }

  get hasError() {
    return !this.isLoading && Boolean(this.errorMessage);
  }

  get isEmpty() {
    return !this.isLoading && !this.errorMessage && !this.hasNodes;
  }

  get showContent() {
    return !this.isLoading && !this.errorMessage && this.hasNodes;
  }

  get showDiagram() {
    return this.showContent && !this.isSmall && !this.engineErrorMessage;
  }

  // While the data loads, on first view or after a scope switch, a viewport that will draw the
  // diagram keeps the caption line, the diagram box and the legend in place, so the page below
  // does not move when the data arrives. A failed read keeps the same box and shows its alert
  // inside it. A phone shows the plain loading line and the plain alert, as its list has no
  // fixed height to keep.
  get reserveDiagram() {
    return !this.isSmall;
  }

  get showReserve() {
    return this.reserveDiagram && (this.isLoading || this.hasError);
  }

  get reserveStatus() {
    return this.isLoading ? LOADING_TEXT : "";
  }

  get showPlainLoading() {
    return !this.reserveDiagram && this.isLoading;
  }

  get showPlainError() {
    return !this.reserveDiagram && this.hasError;
  }

  get diagramReady() {
    return Boolean(this.diagram);
  }

  get listClass() {
    return this.showDiagram
      ? "object-list object-list_assistive"
      : "object-list";
  }

  get caption() {
    if (!this.graph) {
      return "";
    }
    const count = this.graph.objectCount ?? this.nodes.length;
    const objectWord = count === 1 ? "object" : "objects";
    if (this.hasHighlight) {
      const read = this.nodes.filter((node) =>
        this.isHighlighted(node.apiName)
      ).length;
      const subject = read === 1 ? "The one object" : `The ${read} objects`;
      if (this.isPhoneSectionList) {
        const linked = this.listedNames.size - read;
        const verb = read === 1 ? "is" : "are";
        const also =
          linked > 0
            ? `, with the ${linked === 1 ? "one object" : `${linked} objects`} it links to directly`
            : "";
        return `${subject} this section reads ${verb} listed first${also}, with fields and relationships read from the org at each build.`;
      }
      return `${subject} this section reads, highlighted among the ${count} in the data model, with fields and relationships read from the org at each build.`;
    }
    if (this.hasObjects) {
      const subject = count === 1 ? "The one object" : `The ${count} objects`;
      return `${subject} this section reads, with fields and relationships read from the org at each build.`;
    }
    return `${count} ${objectWord}, with fields and relationships read from the org at each build`;
  }

  // The drawn boxes plus a margin, so the diagram fills its canvas, grown to the reserved
  // ratio so it fills the box the CSS keeps for it. The layout box is the fallback before
  // anything is drawn.
  get viewBox() {
    const bounds = boundsOf(
      this.svgNodes.map((node) => ({
        left: node.x,
        top: node.y,
        right: node.x + node.width,
        bottom: node.y + node.height
      })),
      FIT_MARGIN
    );
    let view = { left: 0, top: 0, width: VIEW_WIDTH, height: VIEW_HEIGHT };
    if (bounds) {
      const width = Math.max(bounds.right - bounds.left, MIN_FIT_WIDTH);
      view = {
        left: (bounds.left + bounds.right) / 2 - width / 2,
        top: bounds.top,
        width,
        height: bounds.bottom - bounds.top
      };
    }
    const fitted = fitToRatio(view, DIAGRAM_RATIO);
    const round = (value) => Math.round(value * 10) / 10;
    return [fitted.left, fitted.top, fitted.width, fitted.height]
      .map(round)
      .join(" ");
  }

  get diagramLabel() {
    return `Entity relationship diagram: ${this.caption}. The object list holds the same objects and relationships.`;
  }

  get svgNodes() {
    if (!this.diagram) {
      return [];
    }
    const byName = new Map(this.nodes.map((node) => [node.apiName, node]));
    return this.diagram.nodes.map((placed) => {
      const node = byName.get(placed.id) || {};
      const selected = placed.id === this.selectedApiName;
      const highlighted = this.isHighlighted(placed.id);
      const readBySection = highlighted ? ", read by this section" : "";
      return {
        key: placed.id,
        apiName: placed.id,
        x: placed.x - NODE_WIDTH / 2,
        y: placed.y - NODE_HEIGHT / 2,
        width: NODE_WIDTH,
        height: NODE_HEIGHT,
        labelX: placed.x,
        labelY: placed.y - 3,
        countY: placed.y + 15,
        label: shorten(node.label),
        count: `${node.fieldCount} fields`,
        ariaLabel: `${node.label}, ${node.fieldCount} fields${readBySection}. Show fields.`,
        pressed: selected ? "true" : "false",
        className: [
          "node",
          node.isCustom ? "node_custom" : "node_standard",
          selected ? "node_selected" : "",
          highlighted ? "node_highlight" : "",
          this.hasHighlight && !highlighted ? "node_dim" : ""
        ]
          .filter(Boolean)
          .join(" ")
          .trim()
      };
    });
  }

  get svgEdges() {
    if (!this.diagram) {
      return [];
    }
    return this.diagram.edges.map((edge, index) => {
      const dx = edge.x2 - edge.x1;
      const dy = edge.y2 - edge.y1;
      const start = boxEdge(edge.x1, edge.y1, dx, dy);
      const end = boxEdge(edge.x2, edge.y2, -dx, -dy);
      const masterDetail = edge.kind === KIND_MASTER_DETAIL;
      // An edge with neither end in the section fades with the objects it joins.
      const dim =
        this.hasHighlight &&
        !this.isHighlighted(edge.source) &&
        !this.isHighlighted(edge.target);
      const kindClass = masterDetail ? "edge edge_master" : "edge edge_lookup";
      return {
        key: `${edge.source}.${edge.field}.${index}`,
        x1: start.x,
        y1: start.y,
        x2: end.x,
        y2: end.y,
        isMasterDetail: masterDetail,
        dotRadius: DOT_RADIUS,
        className: dim ? `${kindClass} edge_dim` : kindClass
      };
    });
  }

  // One entry per object, each naming the reference fields it holds, so every node and
  // every edge appears exactly once, apart from the platform self lookups.
  get listItems() {
    const edgesByObject = new Map();
    this.edges.forEach((edge, index) => {
      if (isPlatformSelfLookup(edge)) {
        return;
      }
      if (!edgesByObject.has(edge.fromObject)) {
        edgesByObject.set(edge.fromObject, []);
      }
      edgesByObject.get(edge.fromObject).push({
        key: `${edge.fromObject}.${edge.field}.${index}`,
        text: `${edge.field}: ${kindLabel(edge.kind)} to ${edge.toObject}`
      });
    });
    // The section's own objects come first in the list, which is what a phone shows.
    const ordered = this.hasHighlight
      ? [
          ...this.nodes.filter((node) => this.isHighlighted(node.apiName)),
          ...this.nodes.filter((node) => !this.isHighlighted(node.apiName))
        ]
      : this.nodes;
    const shown = this.isPhoneSectionList
      ? ordered.filter((node) => this.listedNames.has(node.apiName))
      : ordered;
    return shown.map((node) => {
      const relationships = edgesByObject.get(node.apiName) || [];
      const readBySection = this.isHighlighted(node.apiName)
        ? ", read by this section"
        : "";
      return {
        key: node.apiName,
        apiName: node.apiName,
        text: `${objectName(node)}, ${node.fieldCount} fields${readBySection}`,
        buttonLabel: `Show fields of ${node.label}`,
        relationships,
        hasRelationships: relationships.length > 0
      };
    });
  }

  get selectedNode() {
    return this.selectedApiName
      ? this.nodes.find((node) => node.apiName === this.selectedApiName)
      : undefined;
  }

  get hasSelection() {
    return Boolean(this.selectedNode);
  }

  get panelHeading() {
    const node = this.selectedNode;
    return node ? objectName(node) : "";
  }

  get selectedFields() {
    const node = this.selectedNode;
    if (!node || !Array.isArray(node.fields)) {
      return [];
    }
    return node.fields.map((field) => ({
      key: field.apiName,
      apiName: field.apiName,
      label: field.label,
      type: field.isRequired ? `${field.type}, required` : field.type,
      references:
        Array.isArray(field.referenceTo) && field.referenceTo.length
          ? field.referenceTo.join(", ")
          : ""
    }));
  }
}
