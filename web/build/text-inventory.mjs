/**
 * Proves a redesign removed nothing. It records everything each page says, folded text
 * included, and then compares two such records (SPAP-127). A redesign may reword a passage or
 * fold it under a control, but every fact must stay on the page.
 *
 *   node build/text-inventory.mjs collect --out before.json [--dist dist] [--base url]
 *                                         [--widths 390,1280] [--routes /,/contact] [--no-docs]
 *   node build/text-inventory.mjs compare before.json after.json [--json report.json]
 *
 * collect serves --dist itself when no --base is given, like the other fixture build checks.
 * On every route and width it opens each details element, visits each tab and presses each
 * collapsed disclosure button in turn, reading the document and every open shadow root after
 * each step. Content that only exists after a click is still recorded. A page draws some content at one width
 * only, so the record of a route is the union over the widths.
 *
 * What is recorded for each route:
 *   units    the text of each text block (a paragraph, list item, heading, cell, summary,
 *            label or button), whitespace collapsed
 *   numbers  every figure in that text, such as 1,771 or 99% or 5.2
 *   links    every link target, with this site's own origin taken off
 *   labels   the alt text of each picture and the label of each drawing
 *
 * compare fails (exit 1) when a route is gone, or when a number, link or label from the first
 * record is missing on that route in the second. Text units that are gone are listed for
 * review and do not fail, because a concise rewrite changes wording on purpose. The pull
 * request says where each listed unit went.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  docKeysFromFixtures,
  routesFromDist,
  serveDist
} from "./check-overflow.mjs";

const WEB_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  ".."
);
export const DEFAULT_WIDTHS = [390, 1280];
const DOCS_ROUTE = "/docs";

/**
 * Figures in a text: digits with their thousands commas, decimals and a trailing percent.
 * A bare year is a figure too, since a date is a fact.
 */
export function numbersIn(text) {
  return (String(text).match(/\d[\d,]*(?:\.\d+)?%?/g) || []).map((n) =>
    n.replace(/[,.]$/, "")
  );
}

/** Whitespace collapsed and trimmed, so line wrapping in the markup does not count. */
export function normalise(text) {
  return String(text).replace(/\s+/g, " ").trim();
}

/**
 * Text that changes from one read to the next and is not content: the build time, and the
 * footer's count of analytics events, which grows with every press the collector makes. Each
 * pattern is replaced by a fixed word before units and numbers are taken.
 */
export const VOLATILE = [
  // "built Dec 6, 2026, 2:47 AM EST"
  [
    /\bbuilt [A-Z][a-z]{2} \d{1,2}, \d{4},? \d{1,2}:\d{2}\s?(?:AM|PM)?(?: [A-Z]{2,4})?/g,
    "[time]"
  ],
  // ISO times
  [/\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?Z?\b/g, "[time]"],
  // "Analytics events (3)"
  [/\bAnalytics events \(\d+\)/g, "Analytics events (n)"]
];

export function steady(text) {
  return VOLATILE.reduce(
    (out, [re, word]) => out.replace(re, word),
    String(text)
  );
}

/** A link target without this site's own origin, so a local and a live build compare. */
export function linkKey(href, base) {
  const value = String(href || "").trim();
  if (!value || value.startsWith("javascript:")) return "";
  return base && value.startsWith(base)
    ? value.slice(base.length) || "/"
    : value;
}

/**
 * Runs in the page, so it has no imports. It returns every text block, link and label in the
 * document and in each open shadow root, hidden ones included. A block is the nearest
 * ancestor with one of the tags below, so a figure in a bold span stays with its sentence.
 */
export function readPage() {
  const BLOCK = new Set([
    "P",
    "LI",
    "H1",
    "H2",
    "H3",
    "H4",
    "H5",
    "H6",
    "TD",
    "TH",
    "DT",
    "DD",
    "SUMMARY",
    "FIGCAPTION",
    "CAPTION",
    "LABEL",
    "BUTTON",
    "BLOCKQUOTE",
    "PRE",
    "OPTION",
    "LEGEND",
    "A",
    "text",
    "title",
    "desc"
  ]);
  const SKIP = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE"]);
  const parentOf = (node) =>
    node.parentNode instanceof ShadowRoot
      ? node.parentNode.host
      : node.parentNode;
  const blocks = new Map();
  const links = [];
  const labels = [];
  const visit = (root) => {
    const walker = document.createTreeWalker(
      root,
      NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT
    );
    for (let node = walker.currentNode; node; node = walker.nextNode()) {
      if (node.nodeType === Node.ELEMENT_NODE) {
        if (node.shadowRoot) visit(node.shadowRoot);
        if (node.tagName === "A" && node.getAttribute("href"))
          links.push(node.href || node.getAttribute("href"));
        if (node.tagName === "IMG" && node.getAttribute("alt"))
          labels.push(node.getAttribute("alt"));
        if (
          node.getAttribute("role") === "img" ||
          node.tagName.toLowerCase() === "svg"
        ) {
          const label = node.getAttribute("aria-label");
          if (label) labels.push(label);
        }
        continue;
      }
      const text = node.nodeValue;
      if (!text || !text.trim()) continue;
      let element = parentOf(node);
      let skip = false;
      for (let up = element; up; up = parentOf(up)) {
        if (up.nodeType === Node.ELEMENT_NODE && SKIP.has(up.tagName)) {
          skip = true;
          break;
        }
      }
      if (skip) continue;
      let block = element;
      for (
        let up = element;
        up && up.nodeType === Node.ELEMENT_NODE;
        up = parentOf(up)
      ) {
        if (BLOCK.has(up.tagName)) {
          block = up;
          break;
        }
      }
      if (!blocks.has(block)) blocks.set(block, []);
      blocks.get(block).push(text);
    }
  };
  visit(document);
  return {
    units: [...blocks.values()].map((parts) => parts.join(" ")),
    links,
    labels
  };
}

/**
 * Runs in the page. Opens every details element and returns how many tabs are on the page,
 * so the caller can visit each one.
 */
export function openEverything() {
  const all = [];
  const visit = (root) => {
    root.querySelectorAll("*").forEach((element) => {
      all.push(element);
      if (element.shadowRoot) visit(element.shadowRoot);
    });
  };
  visit(document);
  all
    .filter((element) => element.tagName === "DETAILS")
    .forEach((element) => {
      element.open = true;
    });
  return all.filter((element) => element.getAttribute("role") === "tab").length;
}

/** Runs in the page. Presses the tab at an index, counted across every shadow root. */
export function pressTab(index) {
  const tabs = [];
  const visit = (root) => {
    root.querySelectorAll("*").forEach((element) => {
      if (element.getAttribute("role") === "tab") tabs.push(element);
      if (element.shadowRoot) visit(element.shadowRoot);
    });
  };
  visit(document);
  if (tabs[index]) tabs[index].click();
}

/**
 * Runs in the page. Finds the disclosure buttons (those with aria-expanded) outside the site
 * header, and presses the one at the index if it is collapsed. Some groups open one at a
 * time, like the footer's, so the caller reads the page after each press. It returns the
 * current count, since a press can reveal more disclosure buttons.
 */
export function pressDisclosure(index) {
  const buttons = [];
  const visit = (root) => {
    root.querySelectorAll("*").forEach((element) => {
      if (
        element.tagName === "BUTTON" &&
        element.hasAttribute("aria-expanded") &&
        !element.closest("header")
      )
        buttons.push(element);
      if (element.shadowRoot) visit(element.shadowRoot);
    });
  };
  visit(document);
  const button = buttons[index];
  const pressed =
    !!button &&
    button.getAttribute("aria-expanded") === "false" &&
    !button.disabled;
  if (pressed) button.click();
  return { count: buttons.length, pressed };
}

/** Turns what one or more reads of a route returned into its sorted, unique record. */
export function recordOf(reads, base) {
  const units = new Set();
  const numbers = new Set();
  const links = new Set();
  const labels = new Set();
  reads.forEach((read) => {
    read.units.forEach((raw) => {
      const unit = normalise(steady(raw));
      if (!unit) return;
      units.add(unit);
      numbersIn(unit).forEach((n) => numbers.add(n));
    });
    read.links.forEach((href) => {
      const key = linkKey(href, base);
      if (key) links.add(key);
    });
    read.labels.forEach((label) => {
      const text = normalise(steady(label));
      if (text) {
        labels.add(text);
        numbersIn(text).forEach((n) => numbers.add(n));
      }
    });
  });
  const sorted = (set) => [...set].sort();
  return {
    units: sorted(units),
    numbers: sorted(numbers),
    links: sorted(links),
    labels: sorted(labels)
  };
}

/**
 * Compares two inventories. Strict losses are routes, numbers, links and labels that are gone.
 * Units that are gone or new are listed for review.
 */
export function compareInventories(before, after) {
  const routes = [];
  let strict = 0;
  let review = 0;
  Object.keys(before.routes)
    .sort()
    .forEach((route) => {
      const was = before.routes[route];
      const now = after.routes[route];
      if (!now) {
        routes.push({ route, gone: true });
        strict += 1;
        return;
      }
      const missing = (key) => {
        const have = new Set(now[key]);
        return was[key].filter((item) => !have.has(item));
      };
      const added = new Set(was.units);
      const entry = {
        route,
        numbers: missing("numbers"),
        links: missing("links"),
        labels: missing("labels"),
        unitsGone: missing("units"),
        unitsNew: now.units.filter((unit) => !added.has(unit))
      };
      strict += entry.numbers.length + entry.links.length + entry.labels.length;
      review += entry.unitsGone.length;
      routes.push(entry);
    });
  const newRoutes = Object.keys(after.routes).filter((r) => !before.routes[r]);
  return { routes, newRoutes, strict, review };
}

export function formatComparison(result) {
  const lines = [];
  result.routes.forEach((entry) => {
    if (entry.gone) {
      lines.push(`${entry.route}: ROUTE GONE`);
      return;
    }
    const strictItems = [
      ...entry.numbers.map((n) => `number ${n}`),
      ...entry.links.map((l) => `link ${l}`),
      ...entry.labels.map((l) => `label "${l}"`)
    ];
    if (!strictItems.length && !entry.unitsGone.length) return;
    lines.push(`${entry.route}`);
    strictItems.forEach((item) => lines.push(`  LOST ${item}`));
    entry.unitsGone.forEach((unit) => lines.push(`  review, gone: ${unit}`));
    entry.unitsNew.forEach((unit) => lines.push(`  review, new:  ${unit}`));
  });
  if (result.newRoutes.length)
    lines.push(`New routes: ${result.newRoutes.join(", ")}`);
  lines.push(
    `${result.routes.length} routes compared. ${result.strict} lost (numbers, links, labels, routes). ${result.review} text units to account for.`
  );
  return lines.join("\n");
}

async function loadPlaywright() {
  try {
    if (process.env.PLAYWRIGHT_MODULE) {
      const { createRequire } = await import("node:module");
      return createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE);
    }
    return await import("playwright");
  } catch (error) {
    throw new Error(
      `Playwright is not available (${error.code || error.message}). Install it, or set PLAYWRIGHT_MODULE to its folder.`
    );
  }
}

/** Reads every route at every width and returns the inventory. */
export async function collect(options) {
  const { chromium } = await loadPlaywright();
  let served;
  const base = options.base || (served = await serveDist(options.dist)).base;
  const routes = options.routes || routesFromDist(options.dist);
  const targets = [...routes];
  if (options.docs && !options.routes) {
    docKeysFromFixtures().forEach((key) =>
      targets.push(`${DOCS_ROUTE}?doc=${encodeURIComponent(key)}`)
    );
  }
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH || undefined
  });
  const reads = {};
  try {
    for (const width of options.widths) {
      const context = await browser.newContext({
        viewport: { width, height: 900 },
        reducedMotion: "reduce"
      });
      const page = await context.newPage();
      for (const route of targets) {
        await page
          .goto(`${base}${route}`, { waitUntil: "networkidle" })
          .catch(() => {});
        if (route.includes("?doc="))
          await page
            .waitForSelector(".doc-body", { timeout: 4000 })
            .catch(() => {});
        await page
          .evaluate(() => window.scrollTo(0, document.body.scrollHeight))
          .catch(() => {});
        await page.waitForTimeout(400);
        const list = (reads[route] ||= []);
        list.push(await page.evaluate(readPage));
        const tabs = await page.evaluate(openEverything).catch(() => 0);
        await page.waitForTimeout(250);
        list.push(await page.evaluate(readPage));
        for (let i = 0; i < tabs; i++) {
          await page.evaluate(pressTab, i).catch(() => {});
          await page.waitForTimeout(150);
          list.push(await page.evaluate(readPage));
        }
        // Up to 200 presses, so a page that keeps adding buttons still ends.
        let count = 1;
        for (let i = 0; i < count && i < 200; i++) {
          const press = await page
            .evaluate(pressDisclosure, i)
            .catch(() => ({ count: 0, pressed: false }));
          count = press.count;
          if (!press.pressed) continue;
          await page.waitForTimeout(150);
          list.push(await page.evaluate(readPage));
        }
      }
      await context.close();
    }
  } finally {
    await browser.close();
    if (served) served.server.close();
  }
  const inventory = { widths: options.widths, routes: {} };
  Object.entries(reads).forEach(([route, list]) => {
    inventory.routes[route] = recordOf(list, base);
  });
  return inventory;
}

function parseArgs(argv) {
  const [mode, ...rest] = argv;
  const options = {
    mode,
    dist: path.join(WEB_DIR, "dist"),
    widths: DEFAULT_WIDTHS,
    docs: true,
    files: []
  };
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    if (arg === "--dist") options.dist = path.resolve(rest[++i]);
    else if (arg === "--base") options.base = rest[++i];
    else if (arg === "--widths")
      options.widths = rest[++i].split(",").map(Number);
    else if (arg === "--routes") options.routes = rest[++i].split(",");
    else if (arg === "--no-docs") options.docs = false;
    else if (arg === "--out") options.out = rest[++i];
    else if (arg === "--json") options.json = rest[++i];
    else if (arg.startsWith("--")) throw new Error(`Unknown argument ${arg}`);
    else options.files.push(arg);
  }
  return options;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.mode === "collect") {
    if (!options.out) throw new Error("collect needs --out <file>");
    const inventory = await collect(options);
    fs.writeFileSync(options.out, `${JSON.stringify(inventory, null, 2)}\n`);
    const counts = Object.values(inventory.routes).reduce(
      (sum, r) => sum + r.units.length,
      0
    );
    console.log(
      `${Object.keys(inventory.routes).length} routes, ${counts} text units, written to ${options.out}`
    );
    return;
  }
  if (options.mode === "compare") {
    if (options.files.length !== 2)
      throw new Error("compare needs two inventory files");
    const [before, after] = options.files.map((file) =>
      JSON.parse(fs.readFileSync(file, "utf8"))
    );
    const result = compareInventories(before, after);
    if (options.json)
      fs.writeFileSync(options.json, `${JSON.stringify(result, null, 2)}\n`);
    console.log(formatComparison(result));
    process.exitCode = result.strict ? 1 : 0;
    return;
  }
  throw new Error("Use collect or compare");
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 2;
  });
}
