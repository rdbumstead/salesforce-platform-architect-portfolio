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
  toolFigures,
  GOVERNED_OUTCOME_TEMPLATE,
  PERMIT_CHECKS_TEMPLATE,
  TOOL_SIZE_TEMPLATE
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

describe("tool counts", () => {
  const FACTS = {
    readAt: "2026-12-18T13:32:58Z",
    products: {
      glassops: {
        counts: {
          checks: 7,
          canDeny: 5,
          goLines: 1111,
          goTestLines: 2222,
          testFunctions: 333
        }
      }
    }
  };

  it("reads the counts with the day they were read", () => {
    expect(toolFigures(FACTS)).toEqual({
      ...FACTS.products.glassops.counts,
      countsDate: "2026-12-18T13:32:58Z"
    });
    expect(
      outcomeText("base", PERMIT_CHECKS_TEMPLATE, toolFigures(FACTS))
    ).toBe(
      "Every deploy permit draws on 7 checks, from the org Id guard to a passed validation, and 5 of them can deny it, as of December 18, 2026."
    );
    expect(outcomeText("base", TOOL_SIZE_TEMPLATE, toolFigures(FACTS))).toBe(
      "The tool is 1,111 lines of Go with 2,222 lines of tests across 333 test functions, as of December 18, 2026."
    );
  });

  it("gives nothing, so the base is drawn, when anything is missing or wrong", () => {
    const withCounts = (counts, readAt = FACTS.readAt) => ({
      readAt,
      products: { glassops: { counts } }
    });
    const good = FACTS.products.glassops.counts;
    expect(toolFigures(null)).toEqual({});
    expect(toolFigures({ readAt: FACTS.readAt, products: {} })).toEqual({});
    expect(toolFigures(withCounts(good, null))).toEqual({});
    expect(toolFigures(withCounts({ ...good, canDeny: 8 }))).toEqual({});
    for (const field of Object.keys(good)) {
      for (const bad of [0, -1, 1.5, "7", null]) {
        const drawn = toolFigures(withCounts({ ...good, [field]: bad }));
        expect(
          outcomeText("base", PERMIT_CHECKS_TEMPLATE, drawn) === "base" ||
            outcomeText("base", TOOL_SIZE_TEMPLATE, drawn) === "base"
        ).toBe(true);
      }
    }
    expect(
      outcomeText(
        "base",
        TOOL_SIZE_TEMPLATE,
        toolFigures(withCounts(good, "soon"))
      )
    ).toBe("base");
  });
});
