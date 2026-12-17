import test from "node:test";
import assert from "node:assert/strict";
import {
  judge,
  countsFor,
  figureOf,
  withProjectCount,
  formatReport,
  scanShowcase,
  MAX_GAP,
  MIN_TAP,
  DESKTOP,
  FOLD_TITLE_LIMIT
} from "../build/check-showcase.mjs";

const clean = () => ({
  scrollWidth: 390,
  clientWidth: 390,
  taps: [{ name: "a", width: 120, height: 44 }],
  headingToCard: 60,
  headingLines: 1,
  foldCards: [
    { top: 600, number: 700, title: 740, myPart: 780 },
    { top: 600, number: 700, title: 740, myPart: 790 }
  ],
  loneWordTitles: [],
  bareNumbers: [],
  cardCount: 4
});

const kinds = (measure, context) =>
  judge(measure, context).map((finding) => finding.kind);

test("a clean measurement has no findings", () => {
  assert.deepEqual(kinds(clean(), { width: 390, fold: true }), []);
  assert.deepEqual(kinds(clean(), { width: 1280, fold: true }), []);
});

test("sideways scroll is flagged", () => {
  const measure = { ...clean(), scrollWidth: 420 };
  assert.deepEqual(kinds(measure, { width: 390 }), ["scroll"]);
});

test("a tap target under 24 px in either direction is flagged, 24 px is not", () => {
  const measure = {
    ...clean(),
    taps: [
      { name: "thin", width: 100, height: MIN_TAP - 1 },
      { name: "narrow", width: MIN_TAP - 1, height: 40 },
      { name: "exact", width: MIN_TAP, height: MIN_TAP }
    ]
  };
  assert.deepEqual(kinds(measure, { width: 768 }), ["tap", "tap"]);
});

test("the heading to first card limit applies at 390 only", () => {
  const measure = { ...clean(), headingToCard: MAX_GAP + 1 };
  assert.deepEqual(kinds(measure, { width: 390 }), ["gap"]);
  assert.deepEqual(kinds(measure, { width: 360 }), []);
  assert.deepEqual(
    kinds({ ...measure, headingToCard: MAX_GAP }, { width: 390 }),
    []
  );
});

test("at 1280 card 1 must start above 800 px and both titles must end within the limit", () => {
  assert.equal(FOLD_TITLE_LIMIT, 1040);
  const late = clean();
  late.foldCards[0].top = DESKTOP.height;
  late.foldCards[1].title = FOLD_TITLE_LIMIT + 1;
  assert.deepEqual(kinds(late, { width: 1280, fold: true }), ["fold", "fold"]);
  assert.deepEqual(kinds(late, { width: 768, fold: true }), []);
  const secondCardLow = clean();
  secondCardLow.foldCards[1].top = 900;
  assert.deepEqual(kinds(secondCardLow, { width: 1280, fold: true }), []);
});

test("the v3 home passes: titles and numbers below 800 px are fine within the limit", () => {
  const measure = clean();
  measure.foldCards[0] = { top: 776, number: 1060, title: 995, myPart: 1100 };
  measure.foldCards[1] = {
    top: 776,
    number: 1060,
    title: FOLD_TITLE_LIMIT,
    myPart: 1100
  };
  assert.deepEqual(kinds(measure, { width: 1280, fold: true }), []);
});

test("a section heading on more than one line is flagged at every width", () => {
  const measure = { ...clean(), headingLines: 5 };
  assert.deepEqual(kinds(measure, { width: 768 }), ["heading"]);
  assert.deepEqual(kinds(measure, { width: 1280 }), ["heading"]);
  assert.deepEqual(kinds({ ...measure, headingLines: 0 }, { width: 720 }), [
    "heading"
  ]);
  assert.deepEqual(
    kinds({ ...measure, headingLines: null }, { width: 768 }),
    []
  );
});

test("a title ending with one word alone is flagged", () => {
  const measure = {
    ...clean(),
    loneWordTitles: ["Building this site as a production org"]
  };
  const found = judge(measure, { width: 360 });
  assert.equal(found.length, 1);
  assert.equal(found[0].kind, "lone");
  assert.match(found[0].detail, /production org/);
});

test("a number with its label on a later line is flagged", () => {
  const measure = { ...clean(), bareNumbers: ["8"] };
  const found = judge(measure, { width: 390 });
  assert.equal(found.length, 1);
  assert.equal(found[0].kind, "bare");
  assert.match(found[0].detail, /"8" has its label on a later line/);
  assert.deepEqual(kinds({ ...clean(), bareNumbers: [] }, { width: 390 }), []);
});

test("a headline number drawn on more than one line is flagged", () => {
  const measure = {
    ...clean(),
    brokenNumbers: [{ text: "35,353,535,353,535,355", lines: 4 }]
  };
  const found = judge(measure, { width: 360 });
  assert.deepEqual(
    found.map((f) => f.kind),
    ["split"]
  );
  assert.match(found[0].detail, /"35,353,535,353,535,355" is drawn on 4 lines/);
  // Flagged at every width the check scans, not only on phones.
  assert.deepEqual(kinds(measure, { width: 1280, fold: true }), ["split"]);
  assert.deepEqual(
    kinds({ ...clean(), brokenNumbers: [] }, { width: 360 }),
    []
  );
});

test("figureOf takes the leading number and leaves the words after it", () => {
  const nbsp = String.fromCharCode(160);
  const read = (text) => figureOf(text) && figureOf(text).text;
  // The saved production headlines.
  assert.equal(read("$0"), "$0");
  assert.equal(read("8"), "8");
  assert.equal(read("1,771 Apex tests"), "1,771");
  assert.equal(read("35 production deploys"), "35");
  assert.equal(read("2 AI models"), "2");
  assert.equal(read("23 API paths"), "23");
  // Digit groups apart by ordinary or no-break spaces are one figure.
  assert.equal(
    read("35353535 35353535 35353535 35353535 deploys"),
    "35353535 35353535 35353535 35353535"
  );
  assert.equal(
    read(`353535353535${nbsp}353535353535${nbsp}353535353535 deploys`),
    `353535353535${nbsp}353535353535${nbsp}353535353535`
  );
  assert.equal(read("99 % coverage"), "99 %");
  assert.equal(read("10+ years"), "10+");
  // No leading digit: the first run, with no-break spaces joining it.
  assert.equal(read(`Ten${nbsp}staff users`), `Ten${nbsp}staff`);
  assert.equal(read("Five stages"), "Five");
  // Where it starts, past any leading space.
  assert.deepEqual(figureOf("  35 deploys"), { index: 2, text: "35" });
  assert.equal(figureOf("   "), null);
});

test("with production figures the real card count is drawn as well", () => {
  const six = {
    cards: Array.from({ length: 6 }, (_, i) => ({ key: `k${i}` }))
  };
  assert.deepEqual(countsFor([3, 4, 5, 8], six), [3, 4, 5, 8, 6]);
  assert.deepEqual(countsFor([3, 4, 6], six), [3, 4, 6]);
  assert.deepEqual(countsFor([3, 4, 5, 8], null), [3, 4, 5, 8]);
});

test("withProjectCount cuts and pads the saved home read", () => {
  const rows = [
    { key: "a", title: "One" },
    { key: "b", title: "Two" },
    { key: "c", title: "Three" }
  ];
  const html = `<html><script type="application/json" id="site-data">${JSON.stringify({ reads: { "ProjectCardController.getHomeCaseStudies": rows } })}</script></html>`;
  const read = (text, n) => {
    const out = withProjectCount(text, n);
    const body = out.split('id="site-data">')[1].split("</script>")[0];
    return JSON.parse(body).reads["ProjectCardController.getHomeCaseStudies"];
  };
  assert.deepEqual(
    read(html, 2).map((row) => row.key),
    ["a", "b"]
  );
  const eight = read(html, 8);
  assert.equal(eight.length, 8);
  assert.equal(new Set(eight.map((row) => row.key)).size, 8);
  assert.equal(new Set(eight.map((row) => row.title)).size, 8);
  assert.throws(() => withProjectCount("<html></html>", 3), /site-data/);
});

test("withProjectCount keeps a product row in the read and out of the count", () => {
  const key = "ProjectCardController.getHomeCaseStudies";
  const rows = [
    { key: "a", title: "One", liveUrl: "https://ryanbumstead.com/delivery" },
    {
      key: "p",
      title: "Tool",
      liveUrl: "https://ryanbumstead.com/glassops#top"
    }
  ];
  const data = JSON.stringify({ reads: { [key]: rows } });
  const html = `<script type="application/json" id="site-data">${data}</script>`;
  const out = withProjectCount(html, 3, ["glassops"]);
  const body = out.split('id="site-data">')[1].split("</script>")[0];
  assert.deepEqual(
    JSON.parse(body).reads[key].map((row) => row.key),
    ["a", "a-copy1", "a-copy2", "p"]
  );
});

test("the report names the count, width, scheme and rule", () => {
  assert.equal(formatReport([]), "No showcase problems found.");
  const line = formatReport([
    { count: 5, width: 390, scheme: "dark", kind: "gap", detail: "too far" }
  ]);
  assert.match(line, /5 projects {2}390px dark {2}gap {2}too far/);
});

test("scanShowcase reports an empty page with no showcase host", () => {
  const previous = globalThis.document;
  globalThis.document = {
    documentElement: { scrollWidth: 300, clientWidth: 300 },
    querySelector: () => null
  };
  try {
    const measure = scanShowcase();
    assert.equal(measure.cardCount, 0);
    assert.deepEqual(measure.taps, []);
  } finally {
    globalThis.document = previous;
  }
});
