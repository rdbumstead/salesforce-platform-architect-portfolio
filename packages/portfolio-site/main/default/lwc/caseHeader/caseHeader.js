/**
 * @description       : The opening block of a case study page. It carries what c/pageIntro shows
 *                      (eyebrow, the page's one h1, a lead, bullet points and a "Read the design"
 *                      link) and adds up to three figures, a meta line, a row of action links and
 *                      the contents pills. Every value is a builder property, so the copy lives in
 *                      the page's view. The figures are static text from the view, or live
 *                      readings the page already makes: the decision matrix at its starting
 *                      weights, the stats the Delivery page shows, the governed deploy evidence or
 *                      the data model's object count. A reading that cannot be made draws no
 *                      figure and never a zero in its place. While a reading is on its way its
 *                      place is held by a hidden copy of its words with no number, so the page
 *                      under the figures does not move when they land. The contents pills are buttons that
 *                      ask whichever component holds a section to show it, through c/sectionJump.
 *                      On a phone the pills sit behind one "On this page" control and the bullet
 *                      points behind one "What this page shows" control. Both stay in the page.
 *                      A pill pressed in the open phone list closes the list first and asks for
 *                      its section after that render, so the section lands under the header.
 *                      Pairs are written Label=value and separated by a vertical bar. Links are
 *                      shown only when they are an https address or a site path.
 *                      The page's title and its Client pair come from the home card that links to
 *                      the page (ProjectCardController.getHomeCaseStudies), so the question reads
 *                      the same on the card and on the page. The heading the view gives is the
 *                      fallback until the read lands and when no card links here. The figures
 *                      count up once through c/countUp the first time they scroll into view after
 *                      a scroll, with the real figure in the markup from the start and nothing
 *                      moving under reduced motion.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @trailhead         : https://www.salesforce.com/trailblazer/rbumstead
 * @Created           : 12/07/2026
 **/
import { LightningElement, api } from "lwc";
import getStats from "@salesforce/apex/PortfolioStatsController.getStats";
import getMatrix from "@salesforce/apex/DecisionMatrixController.getMatrix";
import getGovernanceEvidence from "@salesforce/apex/GovernanceController.getGovernanceEvidence";
import getSchemaGraph from "@salesforce/apex/SchemaService.getSchemaGraph";
import getHomeCaseStudies from "@salesforce/apex/ProjectCardController.getHomeCaseStudies";
import { jumpTo } from "c/sectionJump";
import { toDesignHref, toPoints } from "c/pageIntro";
import { watchCountUp, figureAt, canCount } from "c/countUp";
import { isPrivateFigure } from "c/caseStudyFigure";
import {
  currentRouteUrl,
  pillarEyebrow,
  pillarForRoute,
  toRouteUrl
} from "c/pillarRail";

/** The stat slots each live source fills. Every other slot comes from the view. */
export const LIVE_SLOTS = Object.freeze({
  matrix: [2, 3],
  delivery: [1, 2, 3],
  glassops: [1, 2],
  schema: [2]
});

/** The highest score an option can earn on one criterion. */
export const MAX_SCORE = 5;

function clean(value) {
  return typeof value === "string" ? value.trim() : "";
}

/**
 * Splits a Label=value list into pairs. A part with no equals sign is a value with no label.
 * @param {string} value the property, parts separated by a vertical bar
 * @returns {Array<{label: string, value: string}>} the pairs in order
 */
export function toPairs(value) {
  return clean(value)
    .split("|")
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const at = part.indexOf("=");
      return at < 0
        ? { label: "", value: part }
        : { label: part.slice(0, at).trim(), value: part.slice(at + 1).trim() };
    })
    .filter((pair) => pair.value);
}

/**
 * A whole number of zero or more as text with thousands separators, or null.
 * @param {*} value the count
 * @returns {string|null} the text
 */
export function countText(value) {
  return Number.isInteger(value) && value >= 0
    ? value.toLocaleString("en-US")
    : null;
}

/**
 * The path a card links to. Production stores a full address, such as
 * https://ryanbumstead.com/delivery, so the origin, the query and the hash come off before the
 * path is compared with the page's route.
 * @param {string} link the card's liveUrl
 * @returns {string} the route URL it points at
 */
function linkPath(link) {
  return toRouteUrl(
    link.replace(/^https?:\/\/[^/]+/i, "").replace(/[?#].*$/, "")
  );
}

/**
 * The home card that points at a page: the one whose link is that page's route. The case page is
 * titled with its card's title, so the question reads the same on the card and on the page.
 * @param {Array} cards the getHomeCaseStudies payload
 * @param {string} route the route URL of the page
 * @returns {object|undefined} the card, or undefined when no card links to the page
 */
export function cardForRoute(cards, route) {
  const wanted = toRouteUrl(route).toLowerCase();
  if (!wanted || !Array.isArray(cards)) {
    return undefined;
  }
  return cards.find(
    (card) =>
      card &&
      typeof card.liveUrl === "string" &&
      linkPath(card.liveUrl).toLowerCase() === wanted
  );
}

/**
 * Text with each " · " kept with the word after it by a no break space, so a wrapped line never
 * ends on a dot.
 * @param {string} text the text
 * @returns {string} the text with its dots glued
 */
function glueDots(text) {
  return text.replace(/ \u00B7 /g, " \u00B7\u00A0");
}

/**
 * The client the card records, worded as the home card words it. Work for a private client ends
 * in "private" unless its line already says so, and private work with no line of its own reads
 * "Private client work".
 * @param {object} card a getHomeCaseStudies row
 * @returns {string} the text, or an empty string when the card records no client
 */
export function clientOf(card) {
  if (!card) {
    return "";
  }
  const line = clean(card.clientLine);
  if (isPrivateFigure(clean(card.figureKey)) && !/\bprivate\b/i.test(line)) {
    return line ? glueDots(`${line} \u00B7 private`) : "Private client work";
  }
  return glueDots(line);
}

/**
 * The weighted totals of the matrix at my starting weights, best first.
 * @param {object} matrix the getMatrix payload
 * @returns {{ranked: Array, max: number}|null} the options with a total, and the most any can score
 */
export function startingTotals(matrix) {
  if (
    !matrix ||
    !Array.isArray(matrix.options) ||
    !Array.isArray(matrix.criteria) ||
    !Array.isArray(matrix.scores) ||
    matrix.options.length === 0 ||
    matrix.criteria.length === 0
  ) {
    return null;
  }
  const scores = new Map();
  matrix.scores.forEach((s) =>
    scores.set(`${s.optionName}|${s.criterionName}`, Number(s.score) || 0)
  );
  const ranked = matrix.options
    .map((option, index) => ({
      label: option.label,
      index,
      total: matrix.criteria.reduce(
        (sum, c) =>
          sum +
          (Number(c.defaultWeight) || 0) *
            (scores.get(`${option.developerName}|${c.developerName}`) || 0),
        0
      )
    }))
    .sort((a, b) => b.total - a.total || a.index - b.index);
  const weights = matrix.criteria.reduce(
    (sum, c) => sum + (Number(c.defaultWeight) || 0),
    0
  );
  return { ranked, max: weights * MAX_SCORE };
}

/**
 * The matrix figures for slots 2 and 3.
 * @param {object} matrix the getMatrix payload
 * @returns {object} slot number to figure
 */
export function matrixFigures(matrix) {
  const totals = startingTotals(matrix);
  if (!totals) {
    return {};
  }
  const { ranked, max } = totals;
  const lead = ranked[0];
  const figures = {};
  if (max > 0) {
    let label = `${lead.label} at my starting weights`;
    if (ranked.length > 1) {
      const gap = lead.total - ranked[1].total;
      label =
        gap > 0
          ? `${lead.label} at my starting weights, ${gap} ahead of ${ranked[1].label}`
          : `${lead.label} and ${ranked[1].label} tie at my starting weights`;
    }
    figures[2] = { value: `${lead.total} of ${max}`, label };
  }
  figures[3] = {
    value: `${ranked.length} ${ranked.length === 1 ? "option" : "options"}`,
    label: `scored on ${matrix.criteria.length} ${
      matrix.criteria.length === 1 ? "criterion" : "criteria"
    }`
  };
  return figures;
}

const SHORT_MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec"
];

/**
 * The day a test run finished, such as "Dec 11, 2026", read from the date part of the time the
 * server sends in UTC. Empty when there is no such time.
 * @param {string} isoTime the time the run finished
 * @returns {string} the day
 */
export function testsDay(isoTime) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(
    typeof isoTime === "string" ? isoTime : ""
  );
  const month = match ? SHORT_MONTHS[Number(match[2]) - 1] : null;
  return month ? `${month} ${Number(match[3])}, ${match[1]}` : "";
}

/**
 * The Delivery figures, worded as the By the numbers panel words them.
 * @param {object} stats the getStats payload
 * @returns {object} slot number to figure
 */
export function deliveryFigures(stats) {
  const figures = {};
  if (!stats || typeof stats !== "object") {
    return figures;
  }
  const apex = countText(stats.latestTestsPassed);
  const jest = countText(stats.latestJestPassed);
  const deploys = countText(stats.deployRuns);
  if (apex !== null) {
    const day = testsDay(stats.latestTestsAt);
    figures[1] = {
      value: apex,
      label: day
        ? `Apex tests passed in the run after the last successful deploy, ${day}`
        : "Apex tests passed in the run after the last successful deploy"
    };
  }
  if (jest !== null) {
    figures[2] = {
      value: jest,
      label: "Jest tests passed in the last successful deploy's run"
    };
  }
  if (deploys !== null) {
    figures[3] = {
      value: deploys,
      label: "production deploys recorded in all, GlassOps and earlier"
    };
  }
  return figures;
}

/**
 * The GlassOps figures: the governed deploys and the drills the gate denied. A drill count of
 * zero draws nothing, as the story's own tiles do.
 * @param {object} evidence the getGovernanceEvidence payload
 * @returns {object} slot number to figure
 */
export function glassopsFigures(evidence) {
  const figures = {};
  if (!evidence || typeof evidence !== "object") {
    return figures;
  }
  const total = countText(evidence.governedTotal);
  if (total !== null) {
    figures[1] = {
      value: total,
      label:
        "governed deploys through GlassOps since November 18, 2026, each with my approval"
    };
  }
  if (Array.isArray(evidence.runs)) {
    const drills = evidence.runs.filter(
      (run) => run && run.workflow === "drill"
    ).length;
    if (drills > 0) {
      figures[2] = {
        value: countText(drills),
        label:
          "drills denied on purpose, test changes made to fail, each a signed deny"
      };
    }
  }
  return figures;
}

/**
 * The data model figure: how many objects the diagram draws.
 * @param {object} graph the getSchemaGraph payload
 * @returns {object} slot number to figure
 */
export function schemaFigures(graph) {
  const count = graph && Array.isArray(graph.nodes) ? graph.nodes.length : -1;
  const text = countText(count);
  return text === null || count === 0
    ? {}
    : {
        2: {
          value: text,
          label: "objects in the data model, read from the org"
        }
      };
}

/**
 * The one sentence where the production deploy count and the governed deploy count meet, so the
 * two never stand apart. It draws only when both counts are read.
 * @param {object} stats the getStats payload
 * @param {object} evidence the getGovernanceEvidence payload
 * @returns {string} the sentence, or an empty string
 */
export function deployReconciliation(stats, evidence) {
  const all = countText(stats && stats.deployRuns);
  const governed = countText(evidence && evidence.governedTotal);
  if (all === null || governed === null) {
    return "";
  }
  return reconciliationText(all, governed);
}

/**
 * The words of that sentence around the two counts.
 * @param {string} all the production deploys, as text
 * @param {string} governed the governed deploys, as text
 * @returns {string} the sentence
 */
function reconciliationText(all, governed) {
  return `${all} production deploys are recorded in all, and ${governed} of them went through GlassOps from November 18, 2026. The rest ran before GlassOps took over, apart from one run on December 11, 2026 that failed at the gate and got no permit, the signed file that says a change may ship.`;
}

const SOURCES = {
  matrix: { read: () => getMatrix(), figures: matrixFigures },
  delivery: { read: () => getStats(), figures: deliveryFigures },
  glassops: { read: () => getGovernanceEvidence(), figures: glassopsFigures },
  schema: {
    read: () => getSchemaGraph({ scope: "employerHub" }),
    figures: schemaFigures
  }
};

/** Stands where a number will be. It takes a line's height and says nothing. */
const NO_NUMBER = "\u00A0\u00A0\u00A0";

/**
 * The words each live source is about to show, by slot, from the same functions that word the
 * real figures, so a placeholder wraps the way its figure will. Only the labels are used. The
 * matrix words its label from its options, so its two are close in length and not equal.
 */
const PENDING_LABELS = Object.freeze({
  matrix: {
    2: "The leading option at my starting weights, ahead of the next one",
    3: "scored on the criteria"
  },
  delivery: labelsOf(
    deliveryFigures({
      latestTestsPassed: 0,
      latestJestPassed: 0,
      deployRuns: 0
    })
  ),
  glassops: labelsOf(
    glassopsFigures({ governedTotal: 0, runs: [{ workflow: "drill" }] })
  ),
  schema: labelsOf(schemaFigures({ nodes: [{}] }))
});

/**
 * The label of each figure, by slot.
 * @param {object} figures slot number to figure
 * @returns {object} slot number to label
 */
function labelsOf(figures) {
  return Object.fromEntries(
    Object.entries(figures).map(([slot, figure]) => [slot, figure.label])
  );
}

/** The sources whose page also shows the sentence that joins the two deploy counts. */
const NOTE_SOURCES = ["delivery", "glassops"];

export default class CaseHeader extends LightningElement {
  @api eyebrow;
  @api heading;
  @api lead;
  @api points;
  @api designLabel;
  @api designUrl;
  @api stat1Value;
  @api stat1Label;
  @api stat2Value;
  @api stat2Label;
  @api stat3Value;
  @api stat3Label;
  @api statSource;
  @api meta;
  @api actions;
  @api contents;

  live = {};
  statsData;
  evidenceData;
  card;
  // The count up of the figures: progress from 0 to 1 and whether it is running.
  countProgress = 1;
  counting = false;
  stopCount;
  settled = false;
  companionSettled = false;
  contentsOpen = false;
  pointsOpen = false;
  connected = false;
  pendingSlug;

  route = currentRouteUrl();

  connectedCallback() {
    this.connected = true;
    this.route = currentRouteUrl();
    this.readCard();
    this.readLive();
    this.readCompanion();
  }

  disconnectedCallback() {
    this.connected = false;
    if (this.stopCount) {
      this.stopCount();
      this.stopCount = undefined;
    }
  }

  /**
   * Reads the home cards once, to find the one for this page. Its title and its client come from
   * the same records as the card, so the page and the card cannot disagree. With no card the
   * page keeps its own heading and shows no client.
   */
  readCard() {
    let pending;
    try {
      pending = Promise.resolve(getHomeCaseStudies());
    } catch (error) {
      pending = Promise.reject(error);
    }
    pending
      .then((cards) => {
        if (this.connected) {
          this.card = cardForRoute(cards, this.route);
        }
      })
      .catch(() => {
        // A failed read leaves the heading the view gave and no client line.
      });
  }

  readLive() {
    const source = SOURCES[clean(this.statSource)];
    if (!source) {
      this.settled = true;
      return;
    }
    let pending;
    try {
      pending = Promise.resolve(source.read());
    } catch (error) {
      pending = Promise.reject(error);
    }
    pending
      .then((data) => {
        if (this.connected) {
          this.live = source.figures(data);
          this.settled = true;
          if (clean(this.statSource) === "delivery") {
            this.statsData = data;
          } else if (clean(this.statSource) === "glassops") {
            this.evidenceData = data;
          }
        }
      })
      .catch(() => {
        if (this.connected) {
          this.live = {};
          this.settled = true;
        }
      });
  }

  /** Reads the count the other page shows, so both counts can sit in one sentence. */
  readCompanion() {
    const key = clean(this.statSource);
    if (!NOTE_SOURCES.includes(key)) {
      this.companionSettled = true;
      return;
    }
    let pending;
    try {
      pending = Promise.resolve(
        key === "delivery" ? getGovernanceEvidence() : getStats()
      );
    } catch (error) {
      pending = Promise.reject(error);
    }
    pending
      .then((data) => {
        if (this.connected) {
          if (key === "delivery") {
            this.evidenceData = data;
          } else {
            this.statsData = data;
          }
          this.companionSettled = true;
        }
      })
      .catch(() => {
        // Without the companion count the sentence is left out, and the figures stand.
        if (this.connected) {
          this.companionSettled = true;
        }
      });
  }

  get statsNote() {
    return deployReconciliation(this.statsData, this.evidenceData);
  }

  get hasStatsNote() {
    return this.hasStats && this.statsNote !== "";
  }

  /** True while the sentence may still come, so its place is held. */
  get notePending() {
    return (
      NOTE_SOURCES.includes(clean(this.statSource)) &&
      !(this.settled && this.companionSettled)
    );
  }

  get pendingNote() {
    return reconciliationText(NO_NUMBER, NO_NUMBER);
  }

  get liveSlots() {
    return LIVE_SLOTS[clean(this.statSource)] || [];
  }

  get statItems() {
    const fixed = [
      [this.stat1Value, this.stat1Label],
      [this.stat2Value, this.stat2Label],
      [this.stat3Value, this.stat3Label]
    ];
    const items = [];
    fixed.forEach(([value, label], index) => {
      const slot = index + 1;
      const figure = this.liveSlots.includes(slot)
        ? this.live[slot]
        : { value: clean(value), label: clean(label) };
      if (figure && figure.value) {
        const isCounting = Boolean(this.counting && canCount(figure.value));
        items.push({
          key: `stat-${slot}`,
          slot,
          value: figure.value,
          label: figure.label,
          isCounting,
          cellClass: isCounting ? "count-cell" : "count-plain",
          finalClass: isCounting ? "count-final count-hidden" : "count-final",
          live: isCounting ? figureAt(figure.value, this.countProgress) : null
        });
      }
    });
    return items;
  }

  /** The figures in slot order, with a hidden placeholder in each slot still being read. */
  get statRows() {
    const items = this.statItems;
    if (!this.statsPending) {
      return items;
    }
    const labels = PENDING_LABELS[clean(this.statSource)];
    const placeholders = this.liveSlots.map((slot) => ({
      key: `pending-${slot}`,
      slot,
      pending: true,
      value: NO_NUMBER,
      label: labels[slot]
    }));
    return [...items, ...placeholders].sort((a, b) => a.slot - b.slot);
  }

  get hasStats() {
    return this.statItems.length > 0;
  }

  get statsPending() {
    return !this.settled && this.liveSlots.length > 0;
  }

  get showStats() {
    return this.hasStats || this.statsPending;
  }

  /**
   * On a pillar's page the eyebrow names the pillar, "Pillar · Business Architecture", from
   * the same helpers the pillar rail uses. A page in no pillar shows the view's own eyebrow.
   */
  get eyebrowText() {
    return pillarEyebrow(pillarForRoute(this.route)) || clean(this.eyebrow);
  }

  /** The card's title when a card links to this page, else the heading the view gave. */
  get headingText() {
    const title = this.card ? clean(this.card.title) : "";
    return title || clean(this.heading);
  }

  get leadText() {
    return clean(this.lead);
  }

  get pointItems() {
    return toPoints(this.points).map((text, index) => ({
      key: `point-${index}`,
      text
    }));
  }

  get hasPoints() {
    return this.pointItems.length > 0;
  }

  get designHref() {
    return toDesignHref(this.designUrl);
  }

  get designText() {
    return clean(this.designLabel) || "Read the design";
  }

  /**
   * The meta line: the client from the card, then the pairs the view gives. A role and a status
   * are shown only where the view records them, never from a guess.
   */
  get metaItems() {
    const client = this.card ? clientOf(this.card) : "";
    const pairs = toPairs(this.meta);
    if (client) {
      pairs.unshift({ label: "Client", value: client });
    }
    return pairs.map((pair, index) => ({
      ...pair,
      key: `meta-${index}`,
      hasLabel: Boolean(pair.label)
    }));
  }

  get hasMeta() {
    return this.metaItems.length > 0;
  }

  get actionItems() {
    return toPairs(this.actions)
      .map((pair, index) => {
        const href = toDesignHref(pair.value);
        const external = href.startsWith("https://");
        return {
          key: `action-${index}`,
          label: pair.label || pair.value,
          href,
          target: external ? "_blank" : undefined,
          rel: external ? "noopener noreferrer" : undefined,
          external,
          className:
            index === 0
              ? "action action-primary"
              : index === 1
                ? "action action-secondary"
                : "action action-link"
        };
      })
      .filter((item) => item.href);
  }

  get hasActions() {
    return this.actionItems.length > 0;
  }

  get pills() {
    return toPairs(this.contents)
      .filter((pair) => pair.label)
      .map((pair, index) => ({
        key: `pill-${index}`,
        label: pair.label,
        slug: pair.value
      }));
  }

  get hasPills() {
    return this.pills.length > 0;
  }

  get toggleLabel() {
    return this.contentsOpen ? "Hide contents" : "On this page";
  }

  get pointsExpandedText() {
    return this.pointsOpen ? "true" : "false";
  }

  get pointsToggleLabel() {
    return this.pointsOpen
      ? "Hide what this page shows"
      : "What this page shows";
  }

  get pointsClass() {
    return this.pointsOpen ? "case-points points-open" : "case-points";
  }

  handlePointsToggle() {
    this.pointsOpen = !this.pointsOpen;
  }

  get expandedText() {
    return this.contentsOpen ? "true" : "false";
  }

  get contentsClass() {
    return this.contentsOpen ? "contents contents-open" : "contents";
  }

  handleToggle() {
    this.contentsOpen = !this.contentsOpen;
  }

  /**
   * Escape closes the open phone list and puts focus back on its control. With the list closed
   * the key is left alone, so a dialog or the tour can still use it.
   */
  handleContentsKeydown(event) {
    if (event.key !== "Escape" || !this.contentsOpen) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    this.contentsOpen = false;
    const toggle = this.template.querySelector('[data-id="contents-toggle"]');
    if (toggle) {
      toggle.focus();
    }
  }

  /**
   * On a phone the open list closes first and the jump waits for that render, because the list
   * closing after the scroll starts would move the section up by the list's height.
   */
  handlePill(event) {
    const slug = event.currentTarget.dataset.slug;
    if (this.contentsOpen) {
      this.pendingSlug = slug;
      this.contentsOpen = false;
      return;
    }
    jumpTo(slug);
  }

  /** Counts the figures up once, the first time they scroll into view after a scroll. */
  watchCount() {
    if (this.stopCount) {
      return;
    }
    const list = this.template.querySelector('[data-id="stats"]');
    if (!list) {
      return;
    }
    this.stopCount = watchCountUp(list, (progress, counting) => {
      this.countProgress = progress;
      this.counting = counting;
    });
  }

  renderedCallback() {
    this.watchCount();
    if (this.pendingSlug) {
      const slug = this.pendingSlug;
      this.pendingSlug = undefined;
      jumpTo(slug);
    }
  }
}
