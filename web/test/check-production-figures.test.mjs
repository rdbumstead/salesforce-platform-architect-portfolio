import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  FIGURES_FILE,
  LOCAL_SOURCE,
  READ_KEY,
  STALE_AFTER_DAYS,
  refresh,
  sourceOf,
  ageInDays,
  ageNote,
  figureChanges,
  figuresFromHtml,
  figuresPath,
  gateCommands,
  readFigures,
  lazyHomeRead,
  readsHomeCards,
  withProductionFigures
} from "../build/check-production-figures.mjs";
import { parseArgs as showcaseArgs } from "../build/check-showcase.mjs";
import {
  parseArgs as alignmentArgs,
  productionPages,
  fileForRoute
} from "../build/check-alignment.mjs";

const page = (data) =>
  `<html><head></head><body><script type="application/json" id="site-data">${JSON.stringify(data)}</script><p>after</p></body></html>`;

const homeRead = (rows) => ({ reads: { [READ_KEY]: rows, Other: [1] } });

const readOf = (html) =>
  JSON.parse(html.split('id="site-data">')[1].split("</script>")[0]).reads[
    READ_KEY
  ];

test("figuresFromHtml keeps the card fields and the build stamp of a production page", () => {
  const html = page({
    build: { fixture: false, builtAt: "2026-12-07T08:31:53Z", commit: "abc" },
    ...homeRead([
      {
        key: "k1",
        title: "One",
        headlineMetric: "35 production deploys",
        headlineLabel: "through GlassOps",
        headlineSource: "GlassOps deploys",
        extra: "dropped"
      }
    ])
  });
  const figures = figuresFromHtml(html, {
    source: "https://example.test/",
    now: new Date("2026-12-07T10:00:00Z")
  });
  assert.equal(figures.readAt, "2026-12-07T10:00:00.000Z");
  assert.equal(figures.builtAt, "2026-12-07T08:31:53Z");
  assert.equal(figures.commit, "abc");
  assert.equal(figures.source, "https://example.test/");
  assert.deepEqual(figures.cards, [
    {
      key: "k1",
      title: "One",
      headlineMetric: "35 production deploys",
      headlineLabel: "through GlassOps",
      headlineSource: "GlassOps deploys"
    }
  ]);
});

test("figuresFromHtml refuses a fixture build, a page with no stamp and a page with no home read", () => {
  const rows = [{ key: "k", title: "T" }];
  assert.throws(
    () =>
      figuresFromHtml(page({ build: { fixture: true }, ...homeRead(rows) })),
    /fixtures/
  );
  assert.throws(() => figuresFromHtml(page(homeRead(rows))), /fixtures/);
  assert.throws(
    () => figuresFromHtml(page({ build: { fixture: false }, reads: {} })),
    /no home case study read/
  );
  assert.throws(() => figuresFromHtml("<html></html>"), /site-data/);
});

test("withProductionFigures replaces only the home read and keeps the rest of the page", () => {
  const html = page({
    build: { fixture: true },
    ...homeRead([{ key: "f1", title: "Fixture", headlineMetric: "5" }])
  });
  const out = withProductionFigures(html, {
    cards: [
      { key: "p1", title: "Real one", headlineMetric: "1771 Apex tests" },
      { key: "p2", title: "Real two", headlineMetric: "35 production deploys" }
    ]
  });
  assert.deepEqual(
    readOf(out).map((row) => row.headlineMetric),
    ["1771 Apex tests", "35 production deploys"]
  );
  const data = JSON.parse(
    out.split('id="site-data">')[1].split("</script>")[0]
  );
  assert.deepEqual(data.reads.Other, [1]);
  assert.ok(out.endsWith("<p>after</p></body></html>"));
  assert.throws(() => withProductionFigures(html, { cards: [] }), /no cards/);
  assert.throws(
    () => withProductionFigures(page({ reads: {} }), { cards: [{ key: "a" }] }),
    /no home case study read/
  );
});

test("a refresh from a local file records a fixed word, never the path", async () => {
  assert.equal(
    sourceOf("https://ryanbumstead.com/"),
    "https://ryanbumstead.com/"
  );
  assert.equal(sourceOf("http://127.0.0.1:8805/"), "http://127.0.0.1:8805/");
  assert.equal(sourceOf(path.join(os.tmpdir(), "page.html")), LOCAL_SOURCE);
  assert.equal(sourceOf("./dist/index.html"), LOCAL_SOURCE);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "figures-refresh-"));
  try {
    const from = path.join(dir, "home.html");
    const file = path.join(dir, "figures.json");
    fs.writeFileSync(
      from,
      page({
        build: { fixture: false, builtAt: "2026-12-07T08:00:00Z", commit: "c" },
        ...homeRead([{ key: "k", title: "T", headlineMetric: "35" }])
      })
    );
    const { figures } = await refresh({ from, file });
    assert.equal(figures.source, LOCAL_SOURCE);
    const saved = fs.readFileSync(file, "utf8");
    assert.equal(JSON.parse(saved).source, "local file");
    assert.ok(
      !saved.includes(path.basename(dir)),
      "the saved file holds no local path"
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a home read the build moved to its own file is found, saved and replaced", () => {
  const html = page({
    build: { fixture: false, builtAt: "2026-12-31T00:00:00Z", commit: "c" },
    reads: { Other: [1] },
    lazy: { [READ_KEY]: "/data/cards.json", More: "/data/more.json" }
  });
  assert.equal(lazyHomeRead(html), "/data/cards.json");
  assert.equal(lazyHomeRead(page(homeRead([{ key: "a" }]))), null);
  assert.equal(readsHomeCards(html), true);
  assert.throws(() => figuresFromHtml(html), /no home case study read/);
  const rows = [{ key: "k", title: "T", extra: "dropped" }];
  assert.deepEqual(figuresFromHtml(html, { rows }).cards, [
    { key: "k", title: "T" }
  ]);
  const out = withProductionFigures(html, { cards: [{ key: "p1" }] });
  assert.deepEqual(readOf(out), [{ key: "p1" }]);
  assert.equal(lazyHomeRead(out), null);
  assert.ok(out.includes("/data/more.json"), "other files stay listed");
});

test("readsHomeCards tells a home page from any other page", () => {
  assert.equal(readsHomeCards(page(homeRead([{ key: "a" }]))), true);
  assert.equal(readsHomeCards(page({ reads: { Other: [] } })), false);
  assert.equal(readsHomeCards("<html>no data</html>"), false);
});

test("the age note warns past the stale limit and not before", () => {
  const figures = { readAt: "2026-12-01T00:00:00Z", source: "s" };
  const fresh = new Date("2026-12-08T00:00:00Z");
  const old = new Date(
    Date.parse(figures.readAt) + (STALE_AFTER_DAYS + 1) * 86400000
  );
  assert.equal(ageInDays(figures, fresh), 7);
  assert.match(
    ageNote(figures, fresh),
    /^Production figures read 2026-12-01, 7 days ago/
  );
  assert.match(ageNote(figures, old), /^STALE: .*--refresh/);
  assert.equal(ageInDays({ readAt: "not a date" }), Infinity);
});

test("figureChanges names each changed number, label and title, and new and gone cards", () => {
  const before = {
    cards: [
      {
        key: "a",
        title: "A",
        headlineMetric: "9 production deploys",
        headlineLabel: "x"
      },
      { key: "b", title: "B", headlineMetric: "1" }
    ]
  };
  const after = {
    cards: [
      {
        key: "a",
        title: "A",
        headlineMetric: "35 production deploys",
        headlineLabel: "x"
      },
      { key: "c", title: "C", headlineMetric: "2" }
    ]
  };
  assert.deepEqual(figureChanges(before, after), [
    '"A" headlineMetric: "9 production deploys" to "35 production deploys"',
    'new card "C": 2',
    'card gone: "B"'
  ]);
  assert.deepEqual(figureChanges(after, after), []);
});

test("figuresPath maps production to the saved file and refuses a missing value", () => {
  assert.equal(figuresPath("production"), FIGURES_FILE);
  assert.equal(figuresPath("x.json"), path.resolve("x.json"));
  assert.throws(() => figuresPath(undefined), /production or a file/);
  assert.throws(() => figuresPath("--json"), /production or a file/);
});

test("both checks take --figures", () => {
  assert.equal(showcaseArgs(["--figures", "production"]).figures, FIGURES_FILE);
  assert.equal(showcaseArgs([]).figures, undefined);
  assert.equal(
    alignmentArgs(["--figures", "production"]).figures,
    FIGURES_FILE
  );
});

test("the gate runs each check on the fixtures and then on production figures", () => {
  const commands = gateCommands({ dist: "/d" });
  assert.deepEqual(
    commands.map((c) => c.name),
    [
      "showcase, fixtures",
      "showcase, production figures",
      "alignment, fixtures",
      "alignment, production figures"
    ]
  );
  assert.deepEqual(commands[0].args, [
    "build/check-showcase.mjs",
    "--dist",
    "/d"
  ]);
  assert.deepEqual(commands[1].args, [
    "build/check-showcase.mjs",
    "--dist",
    "/d",
    "--figures",
    FIGURES_FILE
  ]);
  assert.equal(commands[3].args.at(-1), FIGURES_FILE);
});

test("the alignment check serves production cards on the pages that read them, and only those", () => {
  const dist = fs.mkdtempSync(path.join(os.tmpdir(), "figures-dist-"));
  try {
    fs.writeFileSync(
      path.join(dist, "index.html"),
      page({ ...homeRead([{ key: "f", headlineMetric: "5" }]) })
    );
    fs.writeFileSync(path.join(dist, "contact.html"), page({ reads: {} }));
    fs.writeFileSync(
      path.join(dist, "404.html"),
      page(homeRead([{ key: "x" }]))
    );
    const pages = productionPages(dist, {
      cards: [{ key: "p", headlineMetric: "35 production deploys" }]
    });
    assert.deepEqual([...pages.keys()], ["/"]);
    assert.equal(
      readOf(pages.get("/"))[0].headlineMetric,
      "35 production deploys"
    );
    assert.equal(fileForRoute(dist, "/"), path.join(dist, "index.html"));
    assert.equal(
      fileForRoute(dist, "/contact"),
      path.join(dist, "contact.html")
    );
  } finally {
    fs.rmSync(dist, { recursive: true, force: true });
  }
});

test("the saved production figures are real, complete and carry the computed numbers", () => {
  const figures = readFigures();
  assert.ok(Array.isArray(figures.cards) && figures.cards.length >= 3);
  assert.ok(!Number.isNaN(Date.parse(figures.readAt)));
  assert.ok(figures.builtAt && figures.commit);
  const keys = new Set();
  for (const card of figures.cards) {
    assert.ok(card.key && !keys.has(card.key), "each card has its own key");
    keys.add(card.key);
    assert.ok(card.title, "each card has a title");
    // A label with a token left in it would never reach the page, so it is not a real figure.
    assert.doesNotMatch(card.headlineLabel || "", /\{[a-z]+\}/);
    if (card.headlineSource && card.headlineSource !== "stored")
      assert.match(
        card.headlineMetric,
        /\d/,
        `${card.title} has its computed number`
      );
  }
  assert.ok(
    figures.cards.some(
      (card) => card.headlineSource && card.headlineSource !== "stored"
    ),
    "at least one card carries a computed number"
  );
});
