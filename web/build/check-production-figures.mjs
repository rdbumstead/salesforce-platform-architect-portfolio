/**
 * The home cards as production draws them, for the layout checks. The fixture cards carry short
 * sample numbers, so a check that passes on them can still fail on the real ones: "35 production
 * deploys" pushed its label onto a later line at 360 px while the fixture run passed.
 *
 * The saved file, check-production-figures.json beside this one, holds the home read exactly as
 * the last production build served it. That read is the output of
 * ProjectCardController.getHomeCaseStudies, so the numbers the Apex computes from live counts
 * (Apex tests, GlassOps deploys, API paths, Employer Hub objects, AI providers) are already
 * filled in, and the titles and labels are the real ones. Reading Project__c alone would give the
 * stored text, such as "9 production deploys", where the page shows 35.
 *
 *   node build/check-production-figures.mjs                 print the saved file's age and cards
 *   node build/check-production-figures.mjs --refresh       read the live home page again
 *   node build/check-production-figures.mjs --refresh --from <url or html file>
 *   node build/check-production-figures.mjs --run [--dist dist]
 *                                                           run check-showcase and check-alignment
 *                                                           with the fixtures, then with the saved
 *                                                           production figures
 *
 * A refresh reads the public home page, so it needs no Salesforce login, and it refuses a page
 * built from fixtures and exits 2. A page read from a file records its source as "local file",
 * never the path, because the saved file is tracked. Every run prints how old the saved figures are, and a run on figures
 * older than STALE_AFTER_DAYS says so in its summary, so the file never goes stale silently.
 */
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const BUILD_DIR = path.dirname(fileURLToPath(import.meta.url));
const WEB_DIR = path.resolve(BUILD_DIR, "..");
export const FIGURES_FILE = path.join(
  BUILD_DIR,
  "check-production-figures.json"
);
export const LIVE_HOME = "https://ryanbumstead.com/";
export const READ_KEY = "ProjectCardController.getHomeCaseStudies";
export const STALE_AFTER_DAYS = 30;
const SITE_DATA_OPEN = '<script type="application/json" id="site-data">';
/** The fields a home card reads. Anything else in a row is left out of the saved file. */
export const CARD_FIELDS = [
  "key",
  "title",
  "clientLine",
  "liveUrl",
  "tags",
  "challenge",
  "solution",
  "businessValue",
  "headlineMetric",
  "headlineLabel",
  "headlineSource",
  "myPart",
  "contextLine",
  "decisionLine",
  "figureKey"
];

/** The site data object of a page and where its JSON sits in the html. */
export function siteDataOf(html) {
  const start = html.indexOf(SITE_DATA_OPEN);
  if (start < 0) throw new Error("The page has no site-data script");
  const from = start + SITE_DATA_OPEN.length;
  const to = html.indexOf("</script>", from);
  return { data: JSON.parse(html.slice(from, to)), from, to };
}

/**
 * The address of the file that holds the home read, or null when the page holds the read itself.
 * The build moves a read into its own file once its text is long.
 */
export function lazyHomeRead(html) {
  const { data } = siteDataOf(html);
  if ((data.reads || data)[READ_KEY]) return null;
  return (data.lazy && data.lazy[READ_KEY]) || null;
}

/**
 * The saved figures from a page: its home read cut to the card fields, and its build stamp.
 * rows is the home read when the page keeps it in its own file.
 */
export function figuresFromHtml(
  html,
  { source, now = new Date(), rows: fromFile } = {}
) {
  const { data } = siteDataOf(html);
  const build = data.build || {};
  if (build.fixture !== false) {
    throw new Error(
      "The page was built from fixtures or carries no build stamp, so its figures are not production figures"
    );
  }
  const reads = data.reads || {};
  const rows = reads[READ_KEY] || fromFile;
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new Error("The page has no home case study read");
  }
  const cards = rows.map((row) => {
    const card = {};
    CARD_FIELDS.forEach((field) => {
      if (row[field] !== undefined) card[field] = row[field];
    });
    return card;
  });
  return {
    readAt: now.toISOString(),
    source: source || "",
    builtAt: build.builtAt || null,
    commit: build.commit || null,
    cards
  };
}

/** The page's html with its home read replaced by the saved production cards. */
export function withProductionFigures(html, figures) {
  if (!figures || !Array.isArray(figures.cards) || !figures.cards.length) {
    throw new Error("The production figures hold no cards");
  }
  const { data, from, to } = siteDataOf(html);
  const reads = data.reads || data;
  if (!Array.isArray(reads[READ_KEY]) && !lazyHomeRead(html)) {
    throw new Error("The page has no home case study read to replace");
  }
  // The page reads its own data before it fetches a file, so the saved cards are what it draws.
  reads[READ_KEY] = figures.cards.map((card) => ({ ...card }));
  if (data.lazy) delete data.lazy[READ_KEY];
  return html.slice(0, from) + JSON.stringify(data) + html.slice(to);
}

/** True when the page reads the home cards, so production figures change what it draws. */
export function readsHomeCards(html) {
  try {
    const { data } = siteDataOf(html);
    return (
      Array.isArray((data.reads || data)[READ_KEY]) ||
      Boolean(lazyHomeRead(html))
    );
  } catch {
    return false;
  }
}

/** The figures file a --figures value names. "production" is the saved file. */
export function figuresPath(value) {
  if (!value || value.startsWith("--"))
    throw new Error("--figures needs production or a file");
  return value === "production" ? FIGURES_FILE : path.resolve(value);
}

export function readFigures(file = FIGURES_FILE) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

/** Whole days since the figures were read. */
export function ageInDays(figures, now = new Date()) {
  const read = Date.parse(figures.readAt);
  if (Number.isNaN(read)) return Infinity;
  return Math.floor((now.getTime() - read) / 86400000);
}

/** One line on how old the saved figures are, and whether that is past the limit. */
export function ageNote(figures, now = new Date()) {
  const days = ageInDays(figures, now);
  const when = `read ${figures.readAt.slice(0, 10)}, ${days} day${days === 1 ? "" : "s"} ago`;
  return days > STALE_AFTER_DAYS
    ? `STALE: the production figures were ${when}, past the ${STALE_AFTER_DAYS} day limit. Refresh them with: node build/check-production-figures.mjs --refresh`
    : `Production figures ${when}, from ${figures.source || "an unknown source"}.`;
}

/** One line per card whose number or label differs between two sets of figures. */
export function figureChanges(before, after) {
  const byKey = new Map(
    ((before && before.cards) || []).map((card) => [card.key, card])
  );
  const lines = [];
  for (const card of after.cards) {
    const old = byKey.get(card.key);
    if (!old) {
      lines.push(
        `new card "${card.title}": ${card.headlineMetric || "(no number)"}`
      );
      continue;
    }
    byKey.delete(card.key);
    for (const field of ["title", "headlineMetric", "headlineLabel"]) {
      if (old[field] !== card[field]) {
        lines.push(
          `"${card.title}" ${field}: "${old[field] ?? ""}" to "${card[field] ?? ""}"`
        );
      }
    }
  }
  byKey.forEach((card) => lines.push(`card gone: "${card.title}"`));
  return lines;
}

/** The figures as text, one card a line. */
export function describeFigures(figures) {
  return figures.cards
    .map(
      (card) =>
        `  ${card.headlineMetric || "(no number)"}  ${card.headlineLabel || ""}  [${card.headlineSource || "none"}]`
    )
    .join("\n");
}

async function readPage(from) {
  if (/^https?:\/\//.test(from)) {
    const response = await fetch(from, {
      headers: { "user-agent": "site-layout-check" }
    });
    if (!response.ok) throw new Error(`${from} answered ${response.status}`);
    return response.text();
  }
  return fs.readFileSync(path.resolve(from), "utf8");
}

/**
 * What the saved file records as its source. A page address is kept. A file on this machine is
 * recorded as LOCAL_SOURCE only, because the saved file is tracked and must never hold a path.
 */
export const LOCAL_SOURCE = "local file";
export function sourceOf(from) {
  return /^https?:\/\//.test(from) ? from : LOCAL_SOURCE;
}

export async function refresh({ from = LIVE_HOME, file = FIGURES_FILE } = {}) {
  const html = await readPage(from);
  const lazy = lazyHomeRead(html);
  // The address starts at the site root, so a page saved to a file has no such file beside it.
  const rows =
    lazy && sourceOf(from) !== LOCAL_SOURCE
      ? JSON.parse(await readPage(new URL(lazy, from).href))
      : undefined;
  const figures = figuresFromHtml(html, { source: sourceOf(from), rows });
  const before = fs.existsSync(file) ? readFigures(file) : null;
  fs.writeFileSync(file, `${JSON.stringify(figures, null, 2)}\n`);
  return { figures, changes: figureChanges(before, figures) };
}

/** The commands that run both layout checks, first on the fixtures, then on production figures. */
export function gateCommands({ dist, file = FIGURES_FILE } = {}) {
  const distArgs = dist ? ["--dist", dist] : [];
  const figureArgs = ["--figures", file];
  return [
    {
      name: "showcase, fixtures",
      args: ["build/check-showcase.mjs", ...distArgs]
    },
    {
      name: "showcase, production figures",
      args: ["build/check-showcase.mjs", ...distArgs, ...figureArgs]
    },
    {
      name: "alignment, fixtures",
      args: ["build/check-alignment.mjs", ...distArgs]
    },
    {
      name: "alignment, production figures",
      args: ["build/check-alignment.mjs", ...distArgs, ...figureArgs]
    }
  ];
}

function runGate(options) {
  const figures = readFigures(options.file);
  const note = ageNote(figures);
  console.log(note);
  const results = gateCommands(options).map((command) => {
    console.log(`\n[RUN ] ${command.name}`);
    const run = spawnSync(process.execPath, command.args, {
      cwd: WEB_DIR,
      stdio: "inherit"
    });
    const status = run.status === 0 ? "PASS" : "FAIL";
    console.log(`[${status}] ${command.name}`);
    return { ...command, status };
  });
  console.log("\nLayout checks with fixtures and production figures");
  results.forEach((r) => console.log(`  ${r.status}  ${r.name}`));
  console.log(note);
  return results.every((r) => r.status === "PASS") ? 0 : 1;
}

function parseArgs(argv) {
  const options = { file: FIGURES_FILE };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--refresh") options.refresh = true;
    else if (arg === "--from") options.from = argv[++i];
    else if (arg === "--run") options.run = true;
    else if (arg === "--dist") options.dist = path.resolve(argv[++i]);
    else if (arg === "--file") options.file = path.resolve(argv[++i]);
    else throw new Error(`Unknown argument ${arg}`);
  }
  return options;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.refresh) {
    const { figures, changes } = await refresh(options);
    console.log(
      `Saved ${figures.cards.length} production cards from ${figures.source}, built ${figures.builtAt} at ${figures.commit}.`
    );
    console.log(describeFigures(figures));
    console.log(
      changes.length
        ? `Changed:\n  ${changes.join("\n  ")}`
        : "No figure changed."
    );
    return 0;
  }
  if (options.run) return runGate(options);
  const figures = readFigures(options.file);
  console.log(ageNote(figures));
  console.log(describeFigures(figures));
  return 0;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main()
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error) => {
      console.error(error.message);
      process.exitCode = 2;
    });
}
