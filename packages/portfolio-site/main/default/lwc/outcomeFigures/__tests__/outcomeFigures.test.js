/**
 * @description       : Unit tests for c/outcomeFigures. The sentinel values appear nowhere in the
 *                      source, so a figure that is drawn must have come from the argument.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @Created           : 12/17/2026
 **/
import * as figures from "c/outcomeFigures";

// c/governanceEvidence reaches c/footer, which reads the site base path.
jest.mock(
  "@salesforce/community/basePath",
  () => ({ __esModule: true, default: "/portfolio" }),
  { virtual: true }
);

const {
  fillFigures,
  outcomeText,
  governedFigure,
  testFigures,
  GOVERNED_OUTCOME_TEMPLATE
} = figures;

const SENTENCE = "{testsPassed} tests, {coverage}% coverage, on {testsDate}.";
const GOOD = {
  testsPassed: 7777,
  coverage: 63.7,
  testsDate: "2026-12-11T15:16:01.000Z"
};

describe("fillFigures", () => {
  it("fills every token", () => {
    expect(fillFigures(SENTENCE, GOOD)).toBe(
      "7,777 tests, 63.7% coverage, on December 11, 2026."
    );
    expect(fillFigures(SENTENCE, { ...GOOD, testsPassed: 4242 })).toContain(
      "4,242"
    );
  });

  it.each([
    ["missing", undefined],
    ["null", null],
    ["empty", ""],
    ["NaN", NaN],
    ["negative", -3],
    ["zero", 0],
    ["a string", "7"],
    ["a fraction", 3.5],
    ["Infinity", Infinity]
  ])("returns null when a count is %s", (_name, value) => {
    expect(fillFigures("{testsPassed}", { testsPassed: value })).toBeNull();
  });

  it("returns null when any one token fails", () => {
    expect(
      fillFigures(SENTENCE, { ...GOOD, testsDate: "not a date" })
    ).toBeNull();
    expect(fillFigures(SENTENCE, { ...GOOD, coverage: undefined })).toBeNull();
  });

  it("returns null for an unknown token or no figures", () => {
    expect(fillFigures("{other}", { other: 5 })).toBeNull();
    expect(fillFigures(SENTENCE, null)).toBeNull();
    expect(fillFigures(null, GOOD)).toBeNull();
  });

  it("writes coverage with one decimal and rejects out of range values", () => {
    expect(fillFigures("{coverage}", { coverage: 97 })).toBe("97.0");
    expect(fillFigures("{coverage}", { coverage: 100.01 })).toBeNull();
    expect(fillFigures("{coverage}", { coverage: -1 })).toBeNull();
    expect(fillFigures("{coverage}", { coverage: "97" })).toBeNull();
  });
});

describe("outcomeText", () => {
  it("returns the base when the figures cannot fill the template", () => {
    expect(outcomeText("base", SENTENCE, {})).toBe("base");
  });

  it("returns the filled template otherwise", () => {
    expect(outcomeText("base", SENTENCE, GOOD)).toContain("7,777 tests");
  });
});

describe("pickers", () => {
  it("read the governed total and the test figures", () => {
    expect(governedFigure({ governedTotal: 4242 })).toEqual({
      governedTotal: 4242
    });
    expect(governedFigure(undefined)).toEqual({});
    expect(
      testFigures({
        latestTestsPassed: 7777,
        latestCoverage: 63.7,
        latestTestsAt: "x"
      })
    ).toEqual({ testsPassed: 7777, coverage: 63.7, testsDate: "x" });
    expect(testFigures(null)).toEqual({});
  });
});

describe("templates", () => {
  it("hold no digit outside their tokens", () => {
    const templates = Object.entries(figures).filter(([name]) =>
      name.endsWith("_TEMPLATE")
    );
    expect(templates.length).toBeGreaterThan(0);
    for (const [, template] of templates) {
      expect(template.replace(/\{\w+\}/g, "")).not.toMatch(/\d/);
    }
    expect(GOVERNED_OUTCOME_TEMPLATE).toContain("{governedTotal}");
  });
});
