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
 * the width is reported as "no diagram".
 *
 * The limit is MAX_MISMATCH, in px either way. It has no value yet, so the check only measures
 * and exits 0. With --max-mismatch, or once MAX_MISMATCH is set, it flags every width past the
 * limit and exits 1.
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
/** The most the drawn picture may differ from the reserved height, in px. Not chosen yet. */
export const MAX_MISMATCH = null;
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
  const box = host.shadowRoot.querySelector(".diagram");
  if (!box) return { present: true, diagram: false };
  const svg = box.querySelector(".diagram-svg");
  const width = box.getBoundingClientRect().width;
  const drawnHeight = box.getBoundingClientRect().height;
  if (!svg) return { present: true, diagram: true, drawn: false, width };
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

/** Applies the limit to one measurement. With no limit it never flags. */
export function judge(measure, maxMismatch = MAX_MISMATCH) {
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
      if (!m.present) return `${where}  no data model diagram on the page`;
      if (!m.diagram)
        return `${where}  no diagram, the list shows in its place`;
      if (!m.drawn) return `${where}  the diagram was not drawn`;
      const mismatch = Math.round(mismatchOf(m));
      const line = `${where}  reserved ${Math.round(m.reservedHeight)} px, drawn ${Math.round(m.drawnHeight)} px, picture ${Math.round(m.svgHeight)} px, mismatch ${mismatch > 0 ? "+" : ""}${mismatch} px`;
      return [
        line,
        ...row.findings.map((f) => `    ${f.kind}  ${f.detail}`)
      ].join("\n");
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
      const value = Number(argv[++i]);
      if (!Number.isFinite(value) || value < 0)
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
            findings: judge(measure, options.maxMismatch)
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
  console.log(
    typeof options.maxMismatch === "number"
      ? `Limit ${options.maxMismatch} px: ${flagged} flagged.`
      : "No limit is set, so nothing is flagged. Pass --max-mismatch to apply one."
  );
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
