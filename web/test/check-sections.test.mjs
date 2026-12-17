import test from "node:test";
import assert from "node:assert/strict";
import {
  NARROW_MAX_WIDTH,
  RHYTHM,
  expectedGap,
  formatReport,
  formatTable,
  judgePairs
} from "../build/check-sections.mjs";

test("the rhythm is 72 wide, 56 narrow, 48 after the intro and 24 after the rail", () => {
  assert.equal(RHYTHM.wide, 72);
  assert.equal(RHYTHM.narrow, 56);
  assert.equal(RHYTHM.afterIntro, 48);
  assert.equal(RHYTHM.afterRail, 24);
  assert.equal(RHYTHM.tolerance, 4);
});

test("the expected gap follows the width and the section above", () => {
  assert.equal(expectedGap("c-case-header", 1400), 72);
  assert.equal(expectedGap("c-case-header", 390), 56);
  assert.equal(expectedGap("c-case-header", NARROW_MAX_WIDTH), 56);
  assert.equal(expectedGap("c-case-header", NARROW_MAX_WIDTH + 1), 72);
  assert.equal(expectedGap("c-page-intro", 1400), 48);
  assert.equal(expectedGap("c-page-intro", 390), 48);
  assert.equal(expectedGap("c-pillar-rail", 1400), 24);
  assert.equal(expectedGap("c-pillar-rail", 390), 24);
});

test("a narrower breakpoint moves the switch", () => {
  assert.equal(expectedGap("c-case-header", 800, 767.98), 72);
  assert.equal(expectedGap("c-case-header", 700, 767.98), 56);
});

test("gaps on the rhythm pass, and so do gaps within 4 px of it", () => {
  const pairs = [
    { from: "c-case-header", to: "c-build-approach", gap: 72 },
    { from: "c-build-approach", to: "c-changelog", gap: 76 },
    { from: "c-build-approach", to: "c-changelog", gap: 68 },
    { from: "c-page-intro", to: "c-api-tester", gap: 48 },
    { from: "c-pillar-rail", to: "c-page-intro", gap: 24 }
  ];
  assert.deepEqual(judgePairs(pairs, 1400), []);
});

test("a gap 5 px off the rhythm is flagged with both numbers", () => {
  const found = judgePairs(
    [{ from: "c-case-header", to: "c-build-approach", gap: 77 }],
    1400
  );
  assert.equal(found.length, 1);
  assert.equal(found[0].kind, "gap");
  assert.equal(found[0].element, "c-case-header to c-build-approach");
  assert.match(found[0].detail, /77 px, want 72 px within 4/);
});

test("the narrow value applies at a phone width", () => {
  assert.deepEqual(
    judgePairs([{ from: "c-case-header", to: "c-x", gap: 56 }], 390),
    []
  );
  assert.equal(
    judgePairs([{ from: "c-case-header", to: "c-x", gap: 72 }], 390).length,
    1
  );
});

test("a gap that could not be measured is a miss, never a pass", () => {
  const found = judgePairs(
    [{ from: "c-case-header", to: "c-x", gap: null }],
    1400
  );
  assert.equal(found.length, 1);
  assert.equal(found[0].kind, "unmeasured");
});

test("a negative gap is a measuring fault and is flagged", () => {
  const found = judgePairs(
    [{ from: "c-case-header", to: "c-x", gap: -283 }],
    390
  );
  assert.equal(found.length, 1);
  assert.equal(found[0].kind, "negative");
  assert.match(found[0].detail, /-283/);
});

test("a gap of zero is flagged as a gap, not as a fault", () => {
  const found = judgePairs(
    [{ from: "c-case-header", to: "c-x", gap: 0 }],
    1400
  );
  assert.equal(found[0].kind, "gap");
});

test("the report names the route, the width, the kind and the pair, and says so when clean", () => {
  assert.match(formatReport([]), /on the rhythm/);
  const text = formatReport([
    {
      route: "/delivery",
      width: 1400,
      scheme: "light",
      kind: "gap",
      element: "c-a to c-b",
      detail: "90 px, want 72 px within 4"
    }
  ]);
  assert.equal(
    text,
    "/delivery  1400px light  gap  c-a to c-b  90 px, want 72 px within 4"
  );
});

test("the table has a header and one row per pair", () => {
  const text = formatTable([
    {
      route: "/",
      width: 390,
      from: "c-a",
      to: "c-b",
      gap: 56,
      want: 56,
      fromInset: 0,
      toInset: 0
    }
  ]);
  const lines = text.split("\n");
  assert.equal(lines.length, 2);
  assert.equal(lines[0].split("\t").length, 8);
  assert.equal(lines[1], "/\t390\tc-a\tc-b\t56\t56\t0\t0");
});
