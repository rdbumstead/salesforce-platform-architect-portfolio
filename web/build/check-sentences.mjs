/**
 * Fails when one sentence runs straight into the next on any built page, with no space
 * between a full stop and the capital letter after it ("done.Next"). It happens when a
 * template puts two spans on separate lines, because the template compiler drops the
 * whitespace between tags. This is the check for it, run against the fixture build.
 *
 *   node build/check-sentences.mjs [--dist dist] [--base http://localhost:8796]
 *                                  [--widths 1280,390] [--json file]
 *                                  [--no-docs] [--routes /,/contact]
 *
 * With no --base it serves --dist itself. Every .html file under dist is a route, and every
 * document the docs page lists is a route too. Each state in page-states.mjs is checked as a
 * route of its own, such as Testimonials with no reviews. Each page loads at each width in the light
 * scheme, every details element is opened, and the rendered text is grouped by its nearest
 * block ancestor across shadow roots, the way a reader sees it. A hit is a sentence end
 * (. ! ? :) after a lowercase letter, a digit, a closing bracket or a percent sign, followed
 * straight by a capital letter and a lowercase letter. It exits 1 when anything is flagged.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  routesFromDist,
  docKeysFromFixtures,
  serveDist
} from "./check-overflow.mjs";
import { withStates, targetLabel, gotoTarget } from "./page-states.mjs";

const WEB_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  ".."
);
export const DEFAULT_WIDTHS = [1280, 390];
const DOCS_ROUTE = "/docs";

const HIT = /[a-z0-9)%][.!?:][A-Z][a-z]/g;

// File extensions that follow a dot in a name such as README.Md or Notes.Json.
const FILE_EXTENSIONS = new Set([
  "md",
  "json",
  "js",
  "mjs",
  "cjs",
  "ts",
  "css",
  "html",
  "yml",
  "yaml",
  "xml",
  "txt",
  "csv",
  "pdf",
  "cls",
  "trigger"
]);

/** The whitespace separated token that holds the character at index, and where it is in it. */
function tokenAt(text, index) {
  let start = index;
  while (start > 0 && !/\s/.test(text[start - 1])) start--;
  let end = index;
  while (end < text.length && !/\s/.test(text[end])) end++;
  return { token: text.slice(start, end), offset: index - start };
}

/**
 * Why a match is meant that way, or an empty string when it is a real run together.
 * The skip rules, each with a test:
 *   address     a URL, an email address or a www name
 *   identifier  the word before the stop has a capital in it (Account.Name, sObject.Field),
 *               which is a dotted name and not a sentence
 *   file name   the word after the stop is a file extension (README.Md)
 */
export function skipReason(text, index) {
  const { token, offset } = tokenAt(text, index);
  if (/:\/\/|@|(^|[^\w])www\./i.test(token)) return "address";
  const word = token.slice(0, offset + 1).replace(/^[^A-Za-z0-9]+/, "");
  if (/[A-Z]/.test(word)) return "identifier";
  const after = token.slice(offset + 2).match(/^[A-Za-z]+/);
  if (after && FILE_EXTENSIONS.has(after[0].toLowerCase())) return "file name";
  return "";
}

/**
 * The run together sentences in a piece of text, each as { index, snippet }. Runs of
 * whitespace count as one space, so the same text read from two sources compares equal.
 */
export function findRunTogether(input) {
  const text = String(input).replace(/\s+/g, " ");
  const hits = [];
  for (const match of text.matchAll(HIT)) {
    if (skipReason(text, match.index)) continue;
    hits.push({
      index: match.index,
      snippet: text.slice(
        Math.max(0, match.index - 40),
        Math.min(text.length, match.index + 40)
      )
    });
  }
  return hits;
}

/**
 * Runs in the page. It opens every details element, then returns one entry per block of
 * rendered text: { block, text }. Text inside code, pre, kbd, samp, script, style, template
 * and textarea is left out, and so is anything that is not displayed. It has no imports
 * because Playwright serialises the function.
 */
export function collectBlocks() {
  const SKIP = ["SCRIPT", "STYLE", "TEMPLATE", "CODE", "PRE", "KBD", "SAMP"];
  const SKIP_MORE = ["TEXTAREA", "NOSCRIPT"];
  const parentOf = (node) =>
    node.parentElement || (node.parentNode && node.parentNode.host) || null;
  const walkAll = (root, out) => {
    for (const el of root.querySelectorAll("*")) {
      out.push(el);
      if (el.shadowRoot) walkAll(el.shadowRoot, out);
    }
    return out;
  };
  for (const el of walkAll(document, [])) {
    if (el.tagName === "DETAILS") el.open = true;
  }
  const className = (el) =>
    typeof el.className === "string"
      ? el.className
      : (el.className && el.className.baseVal) || "";
  const describe = (el) => {
    const parts = [];
    let node = el;
    for (let depth = 0; node && depth < 4; depth++, node = parentOf(node)) {
      const classes = className(node)
        .trim()
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 2)
        .join(".");
      parts.unshift(
        `${node.localName || "node"}${node.id ? `#${node.id}` : ""}${classes ? `.${classes}` : ""}`
      );
    }
    return parts.join(" > ");
  };
  const shown = (el) => {
    for (let node = el; node; node = parentOf(node)) {
      const tag = node.tagName || "";
      if (SKIP.includes(tag) || SKIP_MORE.includes(tag)) return false;
      const style = getComputedStyle(node);
      if (style.display === "none" || style.visibility === "hidden")
        return false;
    }
    return true;
  };
  const blockOf = (node) => {
    let el = parentOf(node);
    while (el) {
      const display = getComputedStyle(el).display;
      if (!display.startsWith("inline") && display !== "contents") return el;
      el = parentOf(el);
    }
    return document.body;
  };
  const groups = new Map();
  const walk = (root) => {
    const walker = document.createTreeWalker(
      root,
      NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT
    );
    let node = walker.currentNode;
    while (node) {
      if (node.nodeType === 3) {
        const parent = node.parentElement;
        if (parent && shown(parent)) {
          const block = blockOf(node);
          groups.set(block, (groups.get(block) || "") + node.textContent);
        }
      } else if (node.tagName === "BR" && shown(node)) {
        // A line break is a visible gap, so text on each side of it reads as separate.
        const block = blockOf(node);
        groups.set(block, `${groups.get(block) || ""}\n`);
      } else if (node.shadowRoot) {
        walk(node.shadowRoot);
      }
      node = walker.nextNode();
    }
  };
  walk(document.body);
  return [...groups].map(([block, text]) => ({
    block: describe(block),
    text
  }));
}

/** The text report: one line per finding, grouped by route. */
export function formatReport(results) {
  if (!results.length) return "No run together sentences found.";
  return results
    .map((r) => `${r.route}  ${r.width}px  ${r.block}  "${r.snippet}"`)
    .join("\n");
}

function parseArgs(argv) {
  const options = {
    dist: path.join(WEB_DIR, "dist"),
    widths: DEFAULT_WIDTHS,
    docs: true
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--dist") options.dist = path.resolve(argv[++i]);
    else if (arg === "--base") options.base = argv[++i];
    else if (arg === "--widths")
      options.widths = argv[++i].split(",").map(Number);
    else if (arg === "--json") options.json = argv[++i];
    else if (arg === "--routes")
      // A route may come without its leading slash, because Git Bash rewrites one that has it.
      options.routes = argv[++i]
        .split(",")
        .map((route) => (route.startsWith("/") ? route : `/${route}`));
    else if (arg === "--no-docs") options.docs = false;
    else throw new Error(`Unknown argument ${arg}`);
  }
  return options;
}

/**
 * Playwright from the project, or from the folder PLAYWRIGHT_MODULE names, such as a global
 * install's playwright folder, when the project has none.
 */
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

/** Scans every route at every width in the light scheme. */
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
  try {
    for (const width of options.widths) {
      const context = await browser.newContext({
        viewport: { width, height: 900 },
        colorScheme: "light"
      });
      const page = await context.newPage();
      for (const target of targets) {
        const route = targetLabel(target);
        await gotoTarget(page, base, target, { waitUntil: "networkidle" });
        if (route.includes("?doc="))
          await page
            .waitForSelector(".doc-body", { timeout: 4000 })
            .catch(() => {});
        await page
          .evaluate(() => window.scrollTo(0, document.body.scrollHeight))
          .catch(() => {});
        await page.waitForTimeout(400);
        const blocks = await page.evaluate(collectBlocks);
        const seen = new Set();
        for (const { block, text } of blocks) {
          for (const hit of findRunTogether(text)) {
            const key = `${block}|${hit.snippet}`;
            if (seen.has(key)) continue;
            seen.add(key);
            results.push({ route, width, block, snippet: hit.snippet });
          }
        }
      }
      await context.close();
    }
  } finally {
    await browser.close();
    if (served) served.server.close();
  }
  return { results, routes: targets.length };
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const { results, routes } = await runCheck(options);
  if (options.json)
    fs.writeFileSync(options.json, `${JSON.stringify(results, null, 2)}\n`);
  console.log(formatReport(results));
  console.log(
    `${routes} routes, widths ${options.widths.join(", ")}: ${results.length} flagged.`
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
