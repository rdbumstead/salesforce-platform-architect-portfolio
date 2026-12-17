/**
 * Fails when the visible gap between two neighbouring sections of a page is not the rhythm
 * the site chose: 72 px from the wide breakpoint up and 56 px below it, 48 px from the page
 * intro to the first section, and 24 px from the pillar rail to what follows. Run against
 * the fixture build.
 *
 *   node build/check-sections.mjs [--dist dist] [--base http://localhost:8796]
 *                                 [--widths 1400,390] [--schemes light] [--json file]
 *                                 [--no-docs] [--routes /,/contact] [--table]
 *
 * Each state in page-states.mjs is checked as a route of its own, such as Testimonials with
 * no reviews.
 *
 * It looks at the children of every .column-content, in the order they sit. For each pair
 * of neighbours it measures the visible gap: from the bottom of the last painted thing in
 * one to the top of the first painted thing in the next. Painted means text, an image or
 * svg, a control, or a box with a background or a border, that is visible and not clipped
 * away by an ancestor. A child marked data-empty paints nothing and is stepped over.
 *
 * A gap that cannot be measured is a miss, never a pass. That covers a side with nothing
 * painted and any gap below zero, which means content was collapsed or clipped in a way the
 * walk did not see.
 *
 * It exits 1 when anything is flagged, and 2 when the check itself could not run.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  docKeysFromFixtures,
  routesFromDist,
  serveDist
} from "./check-overflow.mjs";
import { withStates, targetLabel, gotoTarget } from "./page-states.mjs";

const WEB_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  ".."
);
export const DEFAULT_WIDTHS = [1400, 390];
export const DEFAULT_SCHEMES = ["light"];
const DOCS_ROUTE = "/docs";

/** The rhythm, in px. The layout's token and these numbers change together. */
export const RHYTHM = {
  wide: 72,
  narrow: 56,
  afterIntro: 48,
  afterRail: 24,
  tolerance: 4
};

/**
 * The widest window that takes the narrow gap. The layout switches the spacer token at a
 * max-width of 47.99em, so 767 px and below is narrow and 768 px is wide.
 */
export const NARROW_MAX_WIDTH = 767;

/** The gap a pair should have, from the tag of the section above it and the window width. */
export function expectedGap(fromTag, width, narrowMax = NARROW_MAX_WIDTH) {
  if (fromTag === "c-pillar-rail") return RHYTHM.afterRail;
  if (fromTag === "c-page-intro") return RHYTHM.afterIntro;
  return width <= narrowMax ? RHYTHM.narrow : RHYTHM.wide;
}

/**
 * Turns measured pairs into findings. A pair is { from, to, gap } where gap is a number or
 * null when a side painted nothing. A pair with an empty side must not be passed in.
 */
export function judgePairs(pairs, width, narrowMax = NARROW_MAX_WIDTH) {
  const findings = [];
  for (const pair of pairs) {
    const want = expectedGap(pair.from, width, narrowMax);
    const label = `${pair.from} to ${pair.to}`;
    if (pair.gap === null || Number.isNaN(pair.gap)) {
      findings.push({
        kind: "unmeasured",
        element: label,
        detail: `nothing painted on one side, so the gap to ${want} px could not be measured`
      });
    } else if (pair.gap < 0) {
      findings.push({
        kind: "negative",
        element: label,
        detail: `measured ${pair.gap} px, below zero, which is a measuring fault and not a pass`
      });
    } else if (Math.abs(pair.gap - want) > RHYTHM.tolerance) {
      findings.push({
        kind: "gap",
        element: label,
        detail: `${pair.gap} px, want ${want} px within ${RHYTHM.tolerance}`
      });
    }
  }
  return findings;
}

/**
 * Runs in the page and returns the pairs for every .column-content. It has no imports,
 * because Playwright serialises the function.
 */
export function measureGaps() {
  const findAll = (root, selector, out = []) => {
    out.push(...root.querySelectorAll(selector));
    for (const node of root.querySelectorAll("*")) {
      if (node.shadowRoot) findAll(node.shadowRoot, selector, out);
    }
    return out;
  };
  const intersect = (a, b) => {
    if (!a) return b;
    const left = Math.max(a.left, b.left);
    const top = Math.max(a.top, b.top);
    const right = Math.min(a.right, b.right);
    const bottom = Math.min(a.bottom, b.bottom);
    return { left, top, right, bottom };
  };
  const solid = (rect) =>
    rect.right - rect.left > 0 && rect.bottom - rect.top > 0;
  const PAINTED_TAGS = [
    "IMG",
    "SVG",
    "CANVAS",
    "BUTTON",
    "INPUT",
    "SELECT",
    "TEXTAREA",
    "VIDEO"
  ];

  const extent = (root) => {
    let top = Infinity;
    let bottom = -Infinity;
    const add = (rect, clip) => {
      const shown = clip ? intersect(clip, rect) : rect;
      if (!solid(shown)) return;
      top = Math.min(top, shown.top);
      bottom = Math.max(bottom, shown.bottom);
    };
    const visit = (node, clip) => {
      if (node.nodeType === 3) {
        if (!node.textContent.trim()) return;
        const range = document.createRange();
        range.selectNodeContents(node);
        for (const rect of range.getClientRects()) add(rect, clip);
        return;
      }
      if (node.nodeType !== 1) return;
      const style = getComputedStyle(node);
      if (style.display === "none" || style.visibility === "hidden") return;
      if (parseFloat(style.opacity) === 0) return;
      const tag = node.tagName.toUpperCase();
      if (["SCRIPT", "STYLE", "TEMPLATE", "NOSCRIPT"].includes(tag)) return;
      const box = node.getBoundingClientRect();
      const filled =
        (style.backgroundColor !== "rgba(0, 0, 0, 0)" &&
          style.backgroundColor !== "transparent") ||
        style.backgroundImage !== "none" ||
        ["Top", "Bottom", "Left", "Right"].some(
          (side) =>
            parseFloat(style[`border${side}Width`]) > 0 &&
            style[`border${side}Style`] !== "none"
        );
      if (PAINTED_TAGS.includes(tag) || filled) add(box, clip);
      // A fold that stays closed until found (hidden="until-found") skips its content.
      if (style.contentVisibility === "hidden") return;
      let inner = clip;
      if (
        ["hidden", "clip", "auto", "scroll"].includes(style.overflowX) ||
        ["hidden", "clip", "auto", "scroll"].includes(style.overflowY)
      ) {
        inner = intersect(clip, box);
      }
      if (inner && !solid(inner)) return;
      // A folded details element paints only its summary.
      const folded = tag === "DETAILS" && !node.open;
      const children = node.shadowRoot
        ? [...node.shadowRoot.childNodes, ...node.childNodes]
        : [...node.childNodes];
      for (const child of children) {
        if (folded && child.nodeType === 1 && child.tagName !== "SUMMARY")
          continue;
        visit(child, inner);
      }
    };
    visit(root, null);
    return {
      top: top + scrollY,
      bottom: bottom + scrollY,
      none: top === Infinity
    };
  };

  const pairs = [];
  for (const column of findAll(document, ".column-content")) {
    const children = [...column.children].filter(
      (child) =>
        !child.hasAttribute("data-empty") &&
        child.getBoundingClientRect().height > 0
    );
    for (let i = 0; i + 1 < children.length; i++) {
      const a = extent(children[i]);
      const b = extent(children[i + 1]);
      const boxA = children[i].getBoundingClientRect();
      const boxB = children[i + 1].getBoundingClientRect();
      pairs.push({
        from: children[i].localName,
        to: children[i + 1].localName,
        gap: a.none || b.none ? null : Math.round(b.top - a.bottom),
        // How far the painted edge sits inside each box, to show where a gap comes from.
        fromInset: a.none ? null : Math.round(boxA.bottom + scrollY - a.bottom),
        toInset: b.none ? null : Math.round(b.top - (boxB.top + scrollY))
      });
    }
  }
  return pairs;
}

/** The text report: one line per finding, grouped by route. */
export function formatReport(results) {
  if (!results.length) return "Every gap between sections is on the rhythm.";
  return results
    .map(
      (r) =>
        `${r.route}  ${r.width}px ${r.scheme}  ${r.kind}  ${r.element}  ${r.detail}`
    )
    .join("\n");
}

/** Every measured pair as a table row, for the before and after record. */
export function formatTable(rows) {
  const lines = ["route\twidth\tfrom\tto\tgap\twant\tbottom inset\ttop inset"];
  for (const r of rows) {
    lines.push(
      `${r.route}\t${r.width}\t${r.from}\t${r.to}\t${r.gap}\t${r.want}\t${r.fromInset}\t${r.toInset}`
    );
  }
  return lines.join("\n");
}

function parseArgs(argv) {
  const options = {
    dist: path.join(WEB_DIR, "dist"),
    widths: DEFAULT_WIDTHS,
    schemes: DEFAULT_SCHEMES,
    docs: true
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--dist") options.dist = path.resolve(argv[++i]);
    else if (arg === "--base") options.base = argv[++i];
    else if (arg === "--widths")
      options.widths = argv[++i].split(",").map(Number);
    else if (arg === "--schemes") options.schemes = argv[++i].split(",");
    else if (arg === "--json") options.json = argv[++i];
    else if (arg === "--table") options.table = argv[++i];
    else if (arg === "--routes") options.routes = argv[++i].split(",");
    else if (arg === "--no-docs") options.docs = false;
    else throw new Error(`Unknown argument ${arg}`);
  }
  return options;
}

/** Playwright from the project, or from the folder PLAYWRIGHT_MODULE names. */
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

/** Measures every route at every width and scheme. */
export async function runCheck(options) {
  const { chromium } = await loadPlaywright();
  let served;
  const base = options.base || (served = await serveDist(options.dist)).base;
  const routes = options.routes || routesFromDist(options.dist);
  const targets = withStates(routes);
  if (options.docs && !options.routes) {
    docKeysFromFixtures().forEach((key) =>
      targets.push(`${DOCS_ROUTE}?doc=${encodeURIComponent(key)}`)
    );
  }
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH || undefined
  });
  const results = [];
  const rows = [];
  try {
    for (const width of options.widths) {
      for (const scheme of options.schemes) {
        const context = await browser.newContext({
          viewport: { width, height: 900 },
          colorScheme: scheme,
          // With motion reduced the scroll effects start nothing, so every section is at
          // its finished place and fully shown, and no 14 px rise skews a gap.
          reducedMotion: "reduce"
        });
        const page = await context.newPage();
        for (const target of targets) {
          const route = targetLabel(target);
          await gotoTarget(page, base, target, { waitUntil: "networkidle" });
          if (route.includes("?doc="))
            await page
              .waitForSelector(".doc-body", { timeout: 4000 })
              .catch(() => {});
          // Go to the bottom and back so anything that loads on scroll has loaded.
          await page
            .evaluate(() => window.scrollTo(0, document.body.scrollHeight))
            .catch(() => {});
          await page.waitForTimeout(500);
          await page.evaluate(() => window.scrollTo(0, 0)).catch(() => {});
          await page.waitForTimeout(500);
          const pairs = await page.evaluate(measureGaps);
          pairs.forEach((pair) =>
            rows.push({
              route,
              width,
              ...pair,
              want: expectedGap(pair.from, width)
            })
          );
          judgePairs(pairs, width).forEach((finding) =>
            results.push({ route, width, scheme, ...finding })
          );
        }
        await context.close();
      }
    }
  } finally {
    await browser.close();
    if (served) served.server.close();
  }
  return { results, rows, routes: targets.length };
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const { results, rows, routes } = await runCheck(options);
  if (options.json)
    fs.writeFileSync(options.json, `${JSON.stringify(results, null, 2)}\n`);
  if (options.table) fs.writeFileSync(options.table, `${formatTable(rows)}\n`);
  console.log(formatReport(results));
  console.log(
    `${routes} routes, ${rows.length} gaps, widths ${options.widths.join(", ")}, schemes ${options.schemes.join(", ")}: ${results.length} flagged.`
  );
  process.exitCode = results.length ? 1 : 0;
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
