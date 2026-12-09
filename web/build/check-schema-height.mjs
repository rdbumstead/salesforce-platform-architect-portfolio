/**
 * Measures whether the data model diagram (c-schema-visualizer) keeps the height it reserves.
 * The diagram box holds a height while the picture is drawn, so the page below it does not move
 * when the picture arrives. When the drawn picture is taller than that height, either the box
 * grows and the page jumps down as it appears (shift), or the box keeps its height and the
 * picture runs out of it over the legend and the next section (spill). When the picture is
 * shorter, an empty band sits under it (empty).
 *
 *   node build/check-schema-height.mjs [--dist dist] [--routes /business-architecture]
 *                                      [--widths 390,820,1280,1440] [--schemes light]
 *                                      [--max-mismatch px] [--json file]
 *
 * For each width it scrolls the diagram into view, waits for the picture, and measures the box
 * twice: as drawn, and with the picture taken out, which is the height the box reserves. The
 * mismatch is the drawn picture's height, with the box's border and padding, less the reserved
 * height. Above 0 the picture needs that much more room than was kept for it. Below 0 that much
 * of the box stays empty. Under 768 px the component shows a list in place of the picture, and
 * the width is reported as "no diagram" when that list really shows.
 *
 * Nothing to measure is a failure, not a pass: a route with no c-schema-visualizer (a renamed
 * component, a moved or mistyped route), a box whose picture never drew within 10 seconds, no
 * picture at 768 px or wider, or no list below that width. Each is a finding and exits 1.
 *
 * The limit is MAX_MISMATCH, 8 px either way. Every width past it is flagged and the check exits
 * 1. --max-mismatch sets another limit for one run.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { serveDist } from "./check-overflow.mjs";

const WEB_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  ".."
);
export const DEFAULT_ROUTES = ["/business-architecture"];
export const DEFAULT_WIDTHS = [390, 820, 1280, 1440];
export const DEFAULT_SCHEMES = ["light"];
export const VIEWPORT_HEIGHT = 900;
/** The most the drawn picture may differ from the reserved height, in px. */
export const MAX_MISMATCH = 8;
/** The narrowest width at which the component draws the picture, not the object list. */
export const DIAGRAM_MIN_WIDTH = 768;
const HOST = "c-schema-visualizer";

/**
 * Runs in the page. It has no imports because Playwright serialises the function. It finds the
 * diagram box under the open shadow roots and measures it drawn and with the picture taken out.
 */
export function scanSchema(hostName) {
  const find = (root) => {
    const hit = root.querySelector(hostName);
    if (hit) return hit;
    for (const el of root.querySelectorAll("*")) {
      if (el.shadowRoot) {
        const inner = find(el.shadowRoot);
        if (inner) return inner;
      }
    }
    return null;
  };
  const host = find(document);
  if (!host || !host.shadowRoot) return { present: false };
  // The object list shows in place of the picture on a narrow screen. It counts as shown only
  // when it has a size, holds at least one object, and is not the list kept for screen readers.
  const list = host.shadowRoot.querySelector(".object-list");
  const listBox = list && list.getBoundingClientRect();
  const listShown = Boolean(
    list &&
    !list.classList.contains("object-list_assistive") &&
    listBox.width > 2 &&
    listBox.height > 2 &&
    list.querySelector(".object-item")
  );
  const box = host.shadowRoot.querySelector(".diagram");
  if (!box) return { present: true, diagram: false, listShown };
  const svg = box.querySelector(".diagram-svg");
  const width = box.getBoundingClientRect().width;
  const drawnHeight = box.getBoundingClientRect().height;
  if (!svg)
    return { present: true, diagram: true, drawn: false, width, listShown };
  const style = getComputedStyle(box);
  const chrome =
    parseFloat(style.borderTopWidth) +
    parseFloat(style.borderBottomWidth) +
    parseFloat(style.paddingTop) +
    parseFloat(style.paddingBottom);
  const svgHeight = svg.getBoundingClientRect().height;
  const display = svg.style.display;
  svg.style.display = "none";
  const reservedHeight = box.getBoundingClientRect().height;
  svg.style.display = display;
  return {
    present: true,
    diagram: true,
    drawn: true,
    width,
    drawnHeight,
    reservedHeight,
    svgHeight,
    chrome
  };
}

/** The mismatch in px: above 0 the picture needs more room than kept, below 0 the box is part empty. */
export function mismatchOf(measure) {
  if (!measure || !measure.drawn) return null;
  return measure.svgHeight + measure.chrome - measure.reservedHeight;
}

/**
 * What the page should hold at a width: the picture from DIAGRAM_MIN_WIDTH up, the object list
 * below it. A page that holds neither is a finding, so a renamed component, a moved route or a
 * picture that never drew fails the check instead of passing with nothing measured.
 */
export function missingFindings(measure, width) {
  if (!measure || !measure.present)
    return [
      {
        kind: "missing",
        detail: `no ${HOST} on the page, so there is nothing to measure`
      }
    ];
  if (measure.diagram && !measure.drawn)
    return [
      {
        kind: "undrawn",
        detail: "the diagram box is there but its picture was never drawn"
      }
    ];
  if (
    !measure.diagram &&
    typeof width === "number" &&
    width >= DIAGRAM_MIN_WIDTH
  )
    return [
      {
        kind: "undrawn",
        detail: `no diagram at ${width} px, where it is expected from ${DIAGRAM_MIN_WIDTH} px`
      }
    ];
  if (!measure.diagram && !measure.listShown)
    return [
      {
        kind: "missing",
        detail: "neither the diagram nor the object list shows"
      }
    ];
  return [];
}

/**
 * Applies the limit to one measurement at one width. A page with nothing to measure is a
 * finding whatever the limit. A limit that is not a number never flags a height.
 */
export function judge(measure, maxMismatch = MAX_MISMATCH, width) {
  const missing = missingFindings(measure, width);
  if (missing.length) return missing;
  const mismatch = mismatchOf(measure);
  if (typeof maxMismatch !== "number" || mismatch === null) return [];
  if (Math.abs(mismatch) <= maxMismatch) return [];
  const reserved = Math.round(measure.reservedHeight);
  const limit = `the limit is ${maxMismatch}`;
  if (mismatch < 0) {
    return [
      {
        kind: "empty",
        detail: `${Math.round(-mismatch)} px of the ${reserved} px reserved stays empty, ${limit}`
      }
    ];
  }
  // The box grew past what it reserved, so the page below moved when the picture arrived.
  // Whatever the box did not grow by, the picture spills out of it over what follows.
  const grew = Math.max(0, measure.drawnHeight - measure.reservedHeight);
  const spill = Math.max(0, mismatch - grew);
  const findings = [];
  if (grew > 0.5) {
    findings.push({
      kind: "shift",
      detail: `the box grew ${Math.round(grew)} px past the ${reserved} px reserved, so the page moved down, ${limit}`
    });
  }
  if (spill > 0.5) {
    findings.push({
      kind: "spill",
      detail: `the picture runs ${Math.round(spill)} px past the bottom of its ${Math.round(measure.drawnHeight)} px box, over what follows, ${limit}`
    });
  }
  return findings;
}

/** One line per measurement, then one per finding. */
export function formatReport(rows) {
  return rows
    .map((row) => {
      const m = row.measure;
      const where = `${row.route}  ${row.width}px ${row.scheme}`;
      const findings = row.findings.map((f) => `    ${f.kind}  ${f.detail}`);
      const head = (text) => [`${where}  ${text}`, ...findings].join("\n");
      if (!m.present) return head("no data model diagram on the page");
      if (!m.diagram)
        return head(
          m.listShown
            ? "no diagram, the list shows in its place"
            : "no diagram and no list"
        );
      if (!m.drawn) return head("the diagram was not drawn");
      const mismatch = Math.round(mismatchOf(m));
      const line = `${where}  reserved ${Math.round(m.reservedHeight)} px, drawn ${Math.round(m.drawnHeight)} px, picture ${Math.round(m.svgHeight)} px, mismatch ${mismatch > 0 ? "+" : ""}${mismatch} px`;
      return [line, ...findings].join("\n");
    })
    .join("\n");
}

export function parseArgs(argv) {
  const options = {
    dist: path.join(WEB_DIR, "dist"),
    routes: DEFAULT_ROUTES,
    widths: DEFAULT_WIDTHS,
    schemes: DEFAULT_SCHEMES,
    maxMismatch: MAX_MISMATCH
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--dist") options.dist = path.resolve(argv[++i]);
    else if (arg === "--routes") options.routes = argv[++i].split(",");
    else if (arg === "--widths")
      options.widths = argv[++i].split(",").map(Number);
    else if (arg === "--schemes") options.schemes = argv[++i].split(",");
    else if (arg === "--max-mismatch") {
      const text = argv[++i];
      const value = Number(text);
      // Number("") and Number("  ") are 0, so an empty value is refused before it can read as 0.
      if (!text || !text.trim() || !Number.isFinite(value) || value < 0)
        throw new Error("--max-mismatch needs a number of px, 0 or more");
      options.maxMismatch = value;
    } else if (arg === "--json") options.json = argv[++i];
    else throw new Error(`Unknown argument ${arg}`);
  }
  return options;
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

/** Waits for the picture, which starts drawing only once the box is in view. */
async function waitForPicture(page) {
  await page
    .evaluate(
      (hostName) =>
        new Promise((resolve) => {
          const find = (root) => {
            const hit = root.querySelector(hostName);
            if (hit) return hit;
            for (const el of root.querySelectorAll("*")) {
              if (el.shadowRoot) {
                const inner = find(el.shadowRoot);
                if (inner) return inner;
              }
            }
            return null;
          };
          const started = Date.now();
          const tick = () => {
            const host = find(document);
            const root = host && host.shadowRoot;
            const box = root && root.querySelector(".diagram");
            if (box) box.scrollIntoView({ block: "center" });
            const done =
              !host ||
              (root && !box && Date.now() - started > 1500) ||
              (box && box.querySelector(".diagram-svg"));
            if (done || Date.now() - started > 10000) resolve();
            else setTimeout(tick, 200);
          };
          tick();
        }),
      HOST
    )
    .catch(() => {});
  await page.waitForTimeout(400);
}

/** Measures the diagram on each route at each width and scheme. */
export async function runCheck(options) {
  const { chromium } = await loadPlaywright();
  const { server, base } = await serveDist(options.dist);
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH || undefined
  });
  const rows = [];
  try {
    for (const route of options.routes) {
      for (const width of options.widths) {
        for (const scheme of options.schemes) {
          const context = await browser.newContext({
            viewport: { width, height: VIEWPORT_HEIGHT },
            colorScheme: scheme
          });
          await context.route("**/*", (request) => {
            if (request.request().url().startsWith(base))
              return request.continue();
            return request.abort();
          });
          const page = await context.newPage();
          await page.goto(`${base}${route}`, { waitUntil: "networkidle" });
          await waitForPicture(page);
          const measure = await page.evaluate(scanSchema, HOST);
          rows.push({
            route,
            width,
            scheme,
            measure,
            findings: judge(measure, options.maxMismatch, width)
          });
          await context.close();
        }
      }
    }
  } finally {
    await browser.close();
    server.close();
  }
  return rows;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const rows = await runCheck(options);
  if (options.json)
    fs.writeFileSync(options.json, `${JSON.stringify(rows, null, 2)}\n`);
  console.log(formatReport(rows));
  const flagged = rows.reduce((sum, row) => sum + row.findings.length, 0);
  console.log(`Limit ${options.maxMismatch} px: ${flagged} flagged.`);
  process.exitCode = flagged ? 1 : 0;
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
