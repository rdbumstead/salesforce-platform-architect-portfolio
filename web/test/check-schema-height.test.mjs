import test from "node:test";
import assert from "node:assert/strict";
import {
  MAX_MISMATCH,
  formatReport,
  judge,
  mismatchOf,
  parseArgs,
  scanSchema
} from "../build/check-schema-height.mjs";

const drawn = (svgHeight, reservedHeight) => ({
  present: true,
  diagram: true,
  drawn: true,
  width: 1000,
  drawnHeight: Math.max(svgHeight + 2, reservedHeight),
  reservedHeight,
  svgHeight,
  chrome: 2
});

test("the default limit is 8 px and the option overrides it", () => {
  assert.equal(MAX_MISMATCH, 8);
  assert.equal(parseArgs([]).maxMismatch, 8);
  assert.equal(parseArgs(["--max-mismatch", "200"]).maxMismatch, 200);
});

test("the mismatch is the picture with its border less the reserved height", () => {
  assert.equal(mismatchOf(drawn(498, 433)), 67);
  assert.equal(mismatchOf(drawn(398, 433)), -33);
  assert.equal(mismatchOf({ present: true, diagram: false }), null);
  assert.equal(mismatchOf(undefined), null);
});

test("the default limit flags past 8 px and passes at 8 px", () => {
  assert.deepEqual(
    judge(drawn(900, 240)).map((f) => f.kind),
    ["shift"]
  );
  assert.match(judge(drawn(900, 240))[0].detail, /the limit is 8$/);
  // 439 px of picture and 2 px of border is 8 px over a 433 px box.
  assert.deepEqual(judge(drawn(439, 433)), []);
  assert.equal(judge(drawn(440, 433)).length, 1);
  assert.equal(judge({ ...drawn(398, 433) }).length, 1, "an empty band too");
  // A limit that is not a number never flags.
  assert.deepEqual(judge(drawn(900, 240), null), []);
});

test("with a limit a taller picture is a shift and a shorter one leaves the box part empty", () => {
  const shift = judge(drawn(498, 433), 20);
  assert.equal(shift.length, 1);
  assert.equal(shift[0].kind, "shift");
  assert.match(shift[0].detail, /box grew 67 px past the 433 px reserved/);
  const empty = judge(drawn(398, 433), 20);
  assert.equal(empty[0].kind, "empty");
  assert.match(empty[0].detail, /33 px of the 433 px reserved stays empty/);
  assert.deepEqual(judge(drawn(441, 433), 20), []);
  assert.deepEqual(
    judge(drawn(451, 433), 20),
    [],
    "exactly at the limit passes"
  );
  assert.deepEqual(judge({ present: true, diagram: false }, 0), []);
});

test("a picture taller than a box that keeps its height spills out of it", () => {
  // As measured at 1280 on the fixture build: the box keeps 517 px and the picture is 706 px.
  const measure = { ...drawn(706, 517), drawnHeight: 517 };
  assert.equal(Math.round(mismatchOf(measure)), 191);
  const found = judge(measure, 20);
  assert.deepEqual(
    found.map((f) => f.kind),
    ["spill"]
  );
  assert.match(
    found[0].detail,
    /runs 191 px past the bottom of its 517 px box/
  );
  // A box that grew part of the way both shifts the page and spills the rest.
  const both = judge({ ...drawn(706, 517), drawnHeight: 600 }, 20);
  assert.deepEqual(
    both.map((f) => f.kind),
    ["shift", "spill"]
  );
});

test("--max-mismatch takes px and refuses anything else", () => {
  assert.equal(parseArgs(["--max-mismatch", "24"]).maxMismatch, 24);
  assert.equal(parseArgs(["--max-mismatch", "0"]).maxMismatch, 0);
  assert.throws(() => parseArgs(["--max-mismatch", "big"]), /number of px/);
  assert.throws(() => parseArgs(["--max-mismatch", "-1"]), /number of px/);
  assert.deepEqual(parseArgs(["--widths", "390,1440"]).widths, [390, 1440]);
});

test("the report gives each width its heights and names what is missing", () => {
  const text = formatReport([
    {
      route: "/business-architecture",
      width: 1280,
      scheme: "light",
      measure: drawn(498, 433),
      findings: judge(drawn(498, 433), 20)
    },
    {
      route: "/business-architecture",
      width: 390,
      scheme: "light",
      measure: { present: true, diagram: false },
      findings: []
    },
    {
      route: "/x",
      width: 820,
      scheme: "light",
      measure: { present: false },
      findings: []
    }
  ]);
  assert.match(
    text,
    /1280px light {2}reserved 433 px, drawn 500 px, picture 498 px, mismatch \+67 px/
  );
  assert.match(text, /shift {2}the box grew 67 px/);
  assert.match(text, /390px light {2}no diagram, the list shows in its place/);
  assert.match(text, /\/x {2}820px light {2}no data model diagram on the page/);
});

test("scanSchema reports a page with no diagram host", () => {
  const previous = globalThis.document;
  globalThis.document = {
    querySelector: () => null,
    querySelectorAll: () => []
  };
  try {
    assert.deepEqual(scanSchema("c-schema-visualizer"), { present: false });
  } finally {
    globalThis.document = previous;
  }
});
