/**
 * @description       : Unit tests for governanceEvidence. GovernanceController.getGovernanceEvidence
 *                      is a mocked wire adapter. The tests read the rendered list: the total, a
 *                      deploy row with its commit, permit, approver, checks, tests, coverage and
 *                      run link, a drill row with its deny id and failed check, and the honest
 *                      states for a failed read, an unreadable total and an empty list. They also
 *                      pin the link guards, the tour anchor, the text rules and the exception
 *                      note drawn only on the run it is written for.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @Created           : 11/21/2026
 **/
import { jumpTo } from "c/sectionJump";
import { readFileSync } from "fs";
import { join } from "path";
import { createElement } from "@lwc/engine-dom";
import GovernanceEvidence, {
  TOUR_STOP,
  countText,
  coverageText,
  testsText,
  safeRunUrl,
  commitUrl,
  approverUrl,
  checkRows,
  runView,
  EXCEPTION_NOTES,
  exceptionParts,
  EXCEPTION_LINKS,
  linkSegments,
  validRunId,
  evidenceUrl,
  approvalsUrl,
  evidenceLinks,
  evidenceFiles,
  RECORD_HASH,
  RECORD_DRAWN_EVENT,
  EVIDENCE_RELEASE_URL,
  homeDiffersText,
  newestValidatedDeploy
} from "c/governanceEvidence";
import getGovernanceEvidence from "@salesforce/apex/GovernanceController.getGovernanceEvidence";
import getBuildCounts from "@salesforce/apex/ProjectCardController.getBuildCounts";
import { showMe } from "c/tourShowMe";

jest.mock(
  "@salesforce/apex/GovernanceController.getGovernanceEvidence",
  () => {
    const { createApexTestWireAdapter } = require("@salesforce/sfdx-lwc-jest");
    return { default: createApexTestWireAdapter(jest.fn()) };
  },
  { virtual: true }
);

jest.mock(
  "@salesforce/apex/ProjectCardController.getBuildCounts",
  () => {
    const { createApexTestWireAdapter } = require("@salesforce/sfdx-lwc-jest");
    return { default: createApexTestWireAdapter(jest.fn()) };
  },
  { virtual: true }
);

jest.mock(
  "@salesforce/community/basePath",
  () => ({ __esModule: true, default: "/portfolio" }),
  { virtual: true }
);

const SHA = "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678";
const RUN_URL = "https://github.com/seed-owner/sample-repo/actions/runs/101";

function deploy(overrides = {}) {
  return {
    runId: "d1",
    runUrl: RUN_URL,
    commitSha: SHA,
    completedAt: "2026-11-20T21:40:00.000Z",
    workflow: "deploy",
    status: "Success",
    permitId: "sample-permit-1",
    approver: "seed-owner",
    checks: [
      { rule: "validate_passed", outcome: "pass" },
      { rule: "coverage_min", outcome: "pass" },
      { rule: "separation_of_duties", outcome: "skipped" }
    ],
    validateTestsRun: 1687,
    validateTestsFailed: 0,
    validateCoverage: 99.14,
    ...overrides
  };
}

function drill(overrides = {}) {
  return {
    runId: "x1",
    runUrl: "https://github.com/seed-owner/sample-repo/actions/runs/202",
    commitSha: SHA,
    completedAt: "2026-11-21T11:30:00.000Z",
    workflow: "drill",
    status: "Denied",
    permitId: "sample-deny-1",
    approver: null,
    checks: [{ rule: "coverage_min", outcome: "fail" }],
    ...overrides
  };
}

const flushPromises = () => new Promise((resolve) => process.nextTick(resolve));

// The zone the row tests see as the browser's own, so a row's local time does not depend on
// the machine that runs the tests. CI runs in UTC.
const PINNED_ZONE = "America/New_York";
const RealDateTimeFormat = Intl.DateTimeFormat;

function pinZone(timeZone) {
  return jest
    .spyOn(Intl, "DateTimeFormat")
    .mockImplementation(
      (locale, options) =>
        new RealDateTimeFormat(locale, { ...options, timeZone })
    );
}

function create() {
  const element = createElement("c-governance-evidence", {
    is: GovernanceEvidence
  });
  document.body.appendChild(element);
  return element;
}

// A list item, a list or a fold that holds rows reads into the rows' shadow roots, so a test can
// ask one deploy for its permit or its checks as before.
function pierce(node) {
  const holdsRows =
    node.querySelector &&
    (node.matches('[data-id="deploy"], [data-id="drill"]') ||
      node.matches(".older-fold, .runs"));
  if (holdsRows && !node.pierced) {
    node.pierced = true;
    node.querySelector = (selector) => deepAll(node, selector)[0] || null;
    node.querySelectorAll = (selector) => deepAll(node, selector);
  }
  return node;
}

// The rows are drawn by c-governance-run-row, each in its own shadow root. These helpers walk the
// page's shadow tree and then into each row's, in document order, so a test reads a row's content
// the way a visitor sees the page.
function deepAll(root, selector) {
  const found = [];
  const walk = (node) => {
    Array.from(node.children).forEach((child) => {
      if (child.matches(selector)) {
        found.push(pierce(child));
      }
      walk(child);
      if (child.shadowRoot) {
        walk(child.shadowRoot);
      }
    });
  };
  walk(root);
  return found;
}

const q = (element, selector) =>
  deepAll(element.shadowRoot, selector)[0] || null;
const qa = (element, selector) => deepAll(element.shadowRoot, selector);
const text = (node) => node.textContent.replace(/\s+/g, " ").trim();

async function render(data) {
  const element = create();
  getGovernanceEvidence.emit(data);
  await flushPromises();
  return element;
}

describe("c-governance-evidence helpers", () => {
  it("exposes the tour stop it answers to", () => {
    expect(TOUR_STOP).toBe("F");
  });

  it("picks the newest deploy that carries a validation figure", () => {
    const runs = [
      deploy({ runId: "a", completedAt: "2026-11-01T00:00:00.000Z" }),
      deploy({
        runId: "b",
        completedAt: "2026-11-30T00:00:00.000Z",
        validateTestsRun: undefined,
        validateCoverage: undefined
      }),
      deploy({ runId: "c", completedAt: "2026-11-20T00:00:00.000Z" }),
      drill({ completedAt: "2026-12-01T00:00:00.000Z" })
    ];
    expect(newestValidatedDeploy(runs).runId).toBe("c");
    expect(newestValidatedDeploy([])).toBeNull();
    expect(newestValidatedDeploy(undefined)).toBeNull();
  });

  it("says why the home figures differ only when the tests or the coverage do", () => {
    const run = { validateTestsRun: 1766, validateCoverage: 99.1 };
    const whole =
      "The home page shows 1,766 Apex tests at 99% coverage, because it reads the test run after the last successful deploy, which reports coverage to the whole percent.";
    expect(homeDiffersText(run, { apexPassed: 1766, coverage: 99 })).toBe(
      whole
    );
    expect(
      homeDiffersText(
        { validateTestsRun: 1766, validateCoverage: 99.04 },
        { apexPassed: 1766, coverage: 99 }
      )
    ).toBe("");
    expect(
      homeDiffersText(
        { validateTestsRun: 1700, validateCoverage: 99.04 },
        { apexPassed: 1766 }
      )
    ).toBe(
      "The home page shows 1,766 Apex tests, because it reads the test run after the last successful deploy."
    );
    expect(homeDiffersText(run, undefined)).toBe("");
    expect(homeDiffersText(null, { apexPassed: 1766, coverage: 99 })).toBe("");
    expect(homeDiffersText(run, { apexPassed: 1766, coverage: 120 })).toBe("");
  });

  it("formats a whole total and refuses anything else", () => {
    expect(countText(1234)).toBe("1,234");
    expect(countText(0)).toBe("0");
    [null, undefined, "7", 1.5, -1, NaN].forEach((value) => {
      expect(countText(value)).toBeNull();
    });
  });

  it("formats coverage to one decimal and gives nothing for a missing figure", () => {
    expect(coverageText(99.14)).toBe("99.1% coverage");
    expect(coverageText(100)).toBe("100.0% coverage");
    expect(coverageText(99)).toBe("99.0% coverage");
    [null, undefined, "80", NaN, -1, 101].forEach((value) => {
      expect(coverageText(value)).toBe("");
    });
  });

  it("formats the tests, with and without a failed count, and gives nothing for a missing run count", () => {
    expect(testsText(1687, 0)).toBe("1,687 run, 0 failed");
    expect(testsText(122, 2)).toBe("122 run, 2 failed");
    expect(testsText(122, null)).toBe("122 run");
    expect(testsText(null, 5)).toBe("");
  });

  it("links a run only on GitHub", () => {
    expect(safeRunUrl(RUN_URL)).toBe(RUN_URL);
    [
      "http://github.com/x",
      "https://example.com/x",
      "https://github.com/a b",
      'https://github.com/a"b',
      "",
      null
    ].forEach((value) => {
      expect(safeRunUrl(value)).toBeNull();
    });
  });

  it("links a commit only when it is a hash", () => {
    expect(commitUrl(SHA)).toBe(
      `https://github.com/rdbumstead/salesforce-platform-architect-portfolio/commit/${SHA}`
    );
    ["zzzzzzz", "abc", "", null, "a1b2c3d; rm"].forEach((value) => {
      expect(commitUrl(value)).toBeNull();
    });
  });

  it("links an approver only when it is a GitHub login", () => {
    expect(approverUrl("seed-owner")).toBe("https://github.com/seed-owner");
    ["-bad", "bad-", "a--b", "has space", "", null, "a".repeat(40)].forEach(
      (value) => {
        expect(approverUrl(value)).toBeNull();
      }
    );
  });

  it("keeps only checks with a rule and a known outcome", () => {
    expect(checkRows("nope")).toEqual([]);
    const rows = checkRows([
      { rule: "a", outcome: "pass" },
      { rule: "b", outcome: "fail" },
      { rule: "c", outcome: "skipped" },
      { rule: "s", outcome: "satisfied_by_approval" },
      { rule: "w", outcome: "waived_by_config" },
      { rule: "d", outcome: "maybe" },
      { rule: "", outcome: "pass" },
      null
    ]);
    expect(rows.map((row) => [row.rule, row.text, row.failed])).toEqual([
      ["a", "Passed", false],
      ["b", "Failed", true],
      ["c", "Skipped", false],
      ["s", "Approved", false],
      ["w", "Waived", false]
    ]);
  });

  it("builds a view that says what is missing", () => {
    const view = runView(
      {
        workflow: "deploy",
        status: "Weird",
        runUrl: "https://example.com",
        checks: null
      },
      2
    );
    expect(view.key).toBe("run-3");
    expect(view.time).toBe("Date not recorded");
    expect(view.hasTime).toBe(false);
    expect(view.statusText).toBe("Weird");
    expect(view.sha).toBe("not recorded");
    expect(view.id).toBe("not recorded");
    expect(view.approver).toBe("not recorded");
    expect(view.hasRunLink).toBe(false);
    expect(view.hasChecks).toBe(false);
    expect(view.tests).toBe("");
    expect(view.hasTests).toBe(false);
    expect(view.coverage).toBe("");
    expect(view.hasCoverage).toBe(false);
    expect(runView({ status: "" }, 0).statusText).toBe("Unknown");
  });
});

describe("c-governance-evidence", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    jest.clearAllMocks();
  });

  it("says it is loading before the read answers", () => {
    const element = create();
    expect(text(q(element, '[data-id="loading"]'))).toContain("Loading");
    expect(q(element, '[data-id="total"]')).toBeNull();
  });

  it("labels the section Outcome and draws the running total", async () => {
    const element = await render({ governedTotal: 1234, runs: [deploy()] });
    expect(text(q(element, '[data-id="part-label"]'))).toBe("Outcome");
    expect(text(q(element, "h2"))).toBe("The record from production");
    expect(text(q(element, '[data-id="total-value"]'))).toBe("1,234");
    expect(text(q(element, '[data-id="total-label"]'))).toBe(
      "governed production deploys in total"
    );
    expect(text(q(element, '[data-id="total"] dd'))).toBe("1,234");
  });

  it("draws the section open and keeps each stat tile a boxed card", async () => {
    const element = await render({ governedTotal: 1234, runs: [deploy()] });
    const section = q(element, '[data-section="record"]');
    expect(section.classList).toContain("pf-panel_open");
    const tiles = qa(element, ".stat");
    expect(tiles.length).toBeGreaterThan(0);
    tiles.forEach((tile) => {
      expect(tile.classList).toContain("pf-panel");
      expect(tile.classList).not.toContain("pf-panel_open");
    });
  });

  it("never draws a zero when the total cannot be read", async () => {
    const element = await render({ governedTotal: null, runs: [deploy()] });
    expect(q(element, '[data-id="total-value"]')).toBeNull();
    expect(text(q(element, '[data-id="total-unread"]'))).toBe(
      "The running total could not be read just now."
    );
    expect(qa(element, '[data-id="deploy"]')).toHaveLength(1);
  });

  it("says plainly that the read failed, and shows no deploy or total", async () => {
    const element = create();
    getGovernanceEvidence.error();
    await flushPromises();
    expect(text(q(element, '[data-id="error"]'))).toBe(
      "The record could not be read. No deploy is shown, and no total is claimed."
    );
    expect(q(element, '[data-id="total"]')).toBeNull();
    expect(q(element, '[data-id="deploys"]')).toBeNull();
    expect(q(element, '[data-id="loading"]')).toBeNull();
  });

  it("draws a deploy with every fact and a link to the run", async () => {
    const element = await render({ governedTotal: 3, runs: [deploy()] });
    const row = q(element, '[data-id="deploy"]');
    expect(text(row.querySelector("time"))).toMatch(/2026/);
    expect(row.querySelector("time").getAttribute("title")).toBe(
      "2026-11-20 21:40 UTC"
    );
    expect(row.querySelector("time").getAttribute("datetime")).toBe(
      "2026-11-20T21:40:00.000Z"
    );
    expect(text(row.querySelector('[data-id="status"]'))).toBe("Success");
    const commit = row.querySelector('[data-id="commit-link"]');
    expect(commit.getAttribute("href")).toBe(
      `https://github.com/rdbumstead/salesforce-platform-architect-portfolio/commit/${SHA}`
    );
    expect(commit.getAttribute("target")).toBe("_blank");
    expect(commit.getAttribute("rel")).toBe("noopener noreferrer");
    expect(text(commit)).toContain("a1b2c3d");
    expect(text(commit)).toContain("opens in a new tab");
    expect(text(row.querySelector('[data-id="permit"]'))).toBe(
      "sample-permit-1"
    );
    const approver = row.querySelector('[data-id="approver-link"]');
    expect(approver.getAttribute("href")).toBe("https://github.com/seed-owner");
    expect(text(row.querySelector('[data-id="tests"]'))).toBe(
      "1,687 run, 0 failed"
    );
    expect(text(row.querySelector('[data-id="coverage"]'))).toBe(
      "99.1% coverage"
    );
    expect(text(q(element, '[data-id="validate-note"]'))).toContain(
      "from the validation I ran in production before that deploy"
    );
    expect(text(q(element, '[data-id="validate-note"]'))).not.toContain(
      "differ"
    );
    getBuildCounts.emit({ apexPassed: 1805, coverage: 99 });
    await flushPromises();
    expect(text(q(element, '[data-id="home-differs"]'))).toBe(
      "The home page shows 1,805 Apex tests at 99% coverage, because it reads the test run after the last successful deploy, which reports coverage to the whole percent."
    );
    getBuildCounts.emit({ apexPassed: 1687, coverage: 99 });
    await flushPromises();
    expect(text(q(element, '[data-id="home-differs"]'))).toBe(
      "The home page shows 1,687 Apex tests at 99% coverage, because it reads the test run after the last successful deploy, which reports coverage to the whole percent."
    );
    const checks = Array.from(row.querySelectorAll('[data-id="check"]')).map(
      text
    );
    expect(checks).toEqual([
      "validate_passed Passed",
      "coverage_min Passed",
      "separation_of_duties Skipped"
    ]);
    const run = row.querySelector('[data-id="run-link"]');
    expect(run.getAttribute("href")).toBe(RUN_URL);
    expect(text(run)).toBe("Open the run for commit a1b2c3d on GitHub");
    expect(run.getAttribute("aria-label")).toBeNull();
  });

  it("compares only the newest deploy with the home page, so an older count says nothing", async () => {
    const element = await render({
      governedTotal: 2,
      runs: [
        deploy({
          runId: "old",
          completedAt: "2026-11-01T10:00:00.000Z",
          validateTestsRun: 1500,
          validateCoverage: 97.2
        }),
        deploy({
          runId: "new",
          completedAt: "2026-11-20T21:40:00.000Z",
          validateTestsRun: 1766,
          validateCoverage: 99.04
        })
      ]
    });
    getBuildCounts.emit({ apexPassed: 1766, coverage: 99 });
    await flushPromises();
    expect(text(q(element, '[data-id="validate-note"]'))).toContain(
      "They count that one validation run."
    );
    expect(q(element, '[data-id="home-differs"]')).toBeNull();
  });

  it("falls back to plain text for a commit or approver that cannot be linked", async () => {
    const element = await render({
      governedTotal: 1,
      runs: [
        deploy({
          commitSha: "not-a-hash",
          approver: "has space",
          runUrl: "https://example.com/run",
          checks: [],
          completedAt: null,
          validateTestsRun: undefined,
          validateCoverage: undefined
        })
      ]
    });
    const row = q(element, '[data-id="deploy"]');
    expect(row.querySelector('[data-id="commit-link"]')).toBeNull();
    expect(row.querySelector('[data-id="approver-link"]')).toBeNull();
    expect(text(row.querySelector('[data-id="approver-text"]'))).toBe(
      "has space"
    );
    expect(row.querySelector('[data-id="run-link"]')).toBeNull();
    expect(row.querySelector("time")).toBeNull();
    expect(text(row.querySelector(".run-time"))).toBe("Date not recorded");
    expect(text(row.querySelector('[data-id="no-checks"]'))).toBe(
      "No checks were recorded for this deploy."
    );
    expect(row.querySelector('[data-id="tests"]')).toBeNull();
    expect(row.querySelector('[data-id="coverage"]')).toBeNull();
    expect(q(element, '[data-id="validate-note"]')).toBeNull();
    expect(text(row)).not.toMatch(/not recorded.*(tests|coverage)/i);
  });

  it("never shows the old post deploy figures, only the validation's", async () => {
    const element = await render({
      governedTotal: 2,
      runs: [
        deploy({
          runId: "301",
          validateTestsRun: undefined,
          validateTestsFailed: undefined,
          validateCoverage: undefined,
          testsRun: 122,
          testsPassed: 120,
          coverage: 86.44
        }),
        deploy({ runId: "302", testsRun: 5, testsPassed: 5, coverage: 50 })
      ]
    });
    const rows = qa(element, '[data-id="deploy"]');
    expect(rows[0].querySelector('[data-id="tests"]')).toBeNull();
    expect(rows[0].querySelector('[data-id="coverage"]')).toBeNull();
    expect(text(rows[1].querySelector('[data-id="tests"]'))).toBe(
      "1,687 run, 0 failed"
    );
    expect(text(rows[1].querySelector('[data-id="coverage"]'))).toBe(
      "99.1% coverage"
    );
    expect(text(q(element, "section"))).not.toMatch(/120 passed|86.4|122 run/);
  });

  it("says up front that I approve my own changes and what that proves", async () => {
    const element = await render({
      governedTotal: 1,
      runs: [deploy({ runId: "1" })]
    });
    const line = text(q(element, '[data-id="sole-approver"]'));
    expect(line).toContain("I am the only person on this project");
    expect(line).toContain("does not prove that a second person reviewed");
    expect(q(element, "h2").nextElementSibling.dataset.id).toBe(
      "sole-approver"
    );
  });

  it("defines Skipped with the reason the gate gives for each skipped rule", async () => {
    const element = await render({
      governedTotal: 1,
      runs: [deploy({ runId: "1" })]
    });
    const note = text(q(element, '[data-id="skipped-note"]'));
    expect(note).toContain(
      "Skipped means the gate looked at the rule and found nothing to check"
    );
    [
      "window.prod",
      "blackout",
      "coverage_min",
      "destructive_needs_label",
      "analyzer_max_severity"
    ].forEach((rule) => expect(note).toContain(rule));
    expect(note).toContain("no deploy windows are configured");
    // The page and the policy must not drift apart. prod.yaml sets these values.
    expect(note).toContain("at least 90 percent coverage");
    expect(note).toContain("severity 2 or worse");
    expect(note).toContain("needs a label on its pull request");
    expect(note).toContain("operations permit");
    expect(note).not.toMatch(/[\u2013\u2014;]| - /);
  });

  it("shows a missing commit and permit as not recorded", async () => {
    const element = await render({
      governedTotal: 1,
      runs: [deploy({ commitSha: null, permitId: null, approver: null })]
    });
    const row = q(element, '[data-id="deploy"]');
    expect(text(row.querySelector('[data-id="commit-text"]'))).toBe(
      "not recorded"
    );
    expect(text(row.querySelector('[data-id="permit"]'))).toBe("not recorded");
    expect(text(row.querySelector('[data-id="approver-text"]'))).toBe(
      "not recorded"
    );
  });

  it("draws a drill as a deny with its failed check, never as a permit", async () => {
    const element = await render({
      governedTotal: 1,
      runs: [drill(), deploy()]
    });
    expect(qa(element, '[data-id="deploy"]')).toHaveLength(1);
    const row = q(element, '[data-id="drill"]');
    expect(text(row.querySelector('[data-id="status"]'))).toBe("Denied");
    expect(text(row.querySelector('[data-id="deny"]'))).toBe("sample-deny-1");
    expect(text(row)).not.toMatch(/Permit/);
    expect(text(row.querySelector('[data-id="failed-rule"]'))).toBe(
      "coverage_min"
    );
    expect(text(row.querySelector('[data-id="check"]'))).toBe(
      "coverage_min Failed"
    );
    expect(row.querySelector('[data-id="run-link"]').getAttribute("href")).toBe(
      "https://github.com/seed-owner/sample-repo/actions/runs/202"
    );
    expect(text(q(element, '[data-id="drills-lead"]'))).toContain(
      "never counted in the total above"
    );
  });

  it("says when a drill has no recorded failed check or links", async () => {
    const element = await render({
      governedTotal: 1,
      runs: [drill({ checks: [], runUrl: null, commitSha: null })]
    });
    const row = q(element, '[data-id="drill"]');
    expect(text(row.querySelector('[data-id="failed-unknown"]'))).toBe(
      "not recorded"
    );
    expect(row.querySelector('[data-id="checks"]')).toBeNull();
    expect(row.querySelector('[data-id="run-link"]')).toBeNull();
    expect(row.querySelector('[data-id="commit-text"]')).not.toBeNull();
  });

  it("says plainly when no deploy or drill is on record", async () => {
    const element = await render({ governedTotal: 0, runs: [] });
    expect(text(q(element, '[data-id="total-value"]'))).toBe("0");
    expect(text(q(element, '[data-id="no-deploys"]'))).toBe(
      "No governed deploy is on record yet."
    );
    expect(text(q(element, '[data-id="no-drills"]'))).toBe(
      "No drill is on record yet."
    );
  });

  it("treats a read with no runs list as empty", async () => {
    const element = await render({ governedTotal: 2 });
    expect(q(element, '[data-id="no-deploys"]')).not.toBeNull();
    expect(q(element, '[data-id="deploys"]')).toBeNull();
  });

  it("ignores a run that is neither a deploy nor a drill", async () => {
    const element = await render({
      governedTotal: 1,
      runs: [null, { workflow: "other" }, deploy()]
    });
    expect(qa(element, '[data-id="deploy"]')).toHaveLength(1);
    expect(qa(element, '[data-id="drill"]')).toHaveLength(0);
  });

  it("keeps the order of the read, newest first", async () => {
    const element = await render({
      governedTotal: 2,
      runs: [
        deploy({ runId: "new", permitId: "permit-new" }),
        deploy({ runId: "old", permitId: "permit-old" })
      ]
    });
    expect(qa(element, '[data-id="permit"]').map((node) => text(node))).toEqual(
      ["permit-new", "permit-old"]
    );
  });

  it("draws no as of the last build note on the Salesforce site", async () => {
    const element = await render({ governedTotal: 1, runs: [deploy()] });
    expect(q(element, '[data-id="static-note"]')).toBeNull();
  });

  describe("the tour", () => {
    let scrolled;

    beforeEach(() => {
      scrolled = jest.fn();
      Element.prototype.scrollIntoView = scrolled;
    });

    it("anchors stop F on the first run link and focuses it", async () => {
      const element = await render({
        governedTotal: 2,
        runs: [deploy({ runId: "a" }), deploy({ runId: "b" })]
      });
      const anchors = qa(element, "[data-tour-anchor]");
      expect(anchors).toHaveLength(1);
      expect(anchors[0].getAttribute("data-id")).toBe("run-row");
      expect(
        anchors[0].shadowRoot.querySelector('[data-id="run-link"]')
      ).not.toBeNull();
      expect(showMe("F")).toBe(true);
      expect(scrolled).toHaveBeenCalledTimes(1);
      expect(element.shadowRoot.activeElement).toBe(anchors[0]);
      expect(anchors[0].shadowRoot.activeElement).toBe(
        anchors[0].shadowRoot.querySelector('[data-id="run-link"]')
      );
    });

    it("anchors the first deploy that has a run link", async () => {
      const element = await render({
        governedTotal: 2,
        runs: [deploy({ runUrl: null }), deploy({ runId: "b" })]
      });
      const anchor = q(element, "[data-tour-anchor]");
      expect(anchor.closest('[data-id="deploy"]')).toBe(
        qa(element, '[data-id="deploy"]')[1]
      );
    });

    it("anchors the empty note when there is no run link", async () => {
      const element = await render({ governedTotal: 0, runs: [] });
      const anchor = q(element, "[data-tour-anchor]");
      expect(anchor.getAttribute("data-id")).toBe("no-deploys");
      showMe("F");
      expect(element.shadowRoot.activeElement).toBe(anchor);
    });

    it("does not answer for another stop, or after it is removed", async () => {
      const element = await render({ governedTotal: 1, runs: [deploy()] });
      showMe("E");
      expect(scrolled).not.toHaveBeenCalled();
      document.body.removeChild(element);
      showMe("F");
      expect(scrolled).not.toHaveBeenCalled();
    });
  });

  describe("the exception note", () => {
    const NOTED = "44860971341";
    const BASE =
      "https://github.com/rdbumstead/salesforce-platform-architect-portfolio";

    /** The text of a node without the assistive link hints, as a sighted reader sees it. */
    const plain = (node) => {
      const copy = node.cloneNode(true);
      copy.querySelectorAll(".assistive").forEach((hint) => hint.remove());
      return text(copy);
    };

    it("links PR 212, GlassOps 1.0.2, PR 215 and the drill and keeps the text plain", async () => {
      const element = await render({
        governedTotal: 1,
        runs: [deploy({ runId: NOTED, status: "Failure" })]
      });
      const note = q(element, '[data-id="exception"]');
      const links = Array.from(note.querySelectorAll('[data-id="note-link"]'));
      expect(links.map((link) => plain(link))).toEqual([
        "The run then ended as a failure",
        "PR 212",
        "GlassOps 1.0.2",
        "PR 215",
        "a drill"
      ]);
      expect(links.map((link) => link.getAttribute("href"))).toEqual([
        `${BASE}/actions/runs/44860971341/attempts/1`,
        `${BASE}/pull/212`,
        "https://github.com/glassops-platform/glassops/releases/tag/v1.0.2",
        `${BASE}/pull/215`,
        `${BASE}/actions/runs/44977656725`
      ]);
      links.forEach((link) => {
        expect(link.getAttribute("target")).toBe("_blank");
        expect(link.getAttribute("rel")).toBe("noopener noreferrer");
        expect(link.classList.contains("evidence-link")).toBe(true);
        expect(text(link.querySelector(".assistive"))).toBe(
          ", on GitHub, opens in a new tab"
        );
      });
      expect(plain(note.querySelector('[data-id="fix"]'))).toBe(
        EXCEPTION_NOTES[NOTED].fix
      );
      expect(plain(note.querySelector('[data-id="impact"]'))).toBe(
        EXCEPTION_NOTES[NOTED].impact
      );
    });

    it("points the row's own run link at the failed attempt of the noted run", async () => {
      const element = await render({
        governedTotal: 1,
        runs: [deploy({ runId: NOTED, status: "Failure" })]
      });
      expect(q(element, '[data-id="run-link"]').getAttribute("href")).toBe(
        `${BASE}/actions/runs/44860971341/attempts/1`
      );
    });

    it("notes run 44971680225 as a success with a red run page and links the passing rerun", async () => {
      const SMOKE = "44971680225";
      const element = await render({
        governedTotal: 1,
        runs: [deploy({ runId: SMOKE })]
      });
      const row = q(element, '[data-id="deploy"]');
      expect(text(row.querySelector('[data-id="status"]'))).toBe("Success");
      const note = row.querySelector('[data-id="exception"]');
      expect(note).not.toBeNull();
      const links = Array.from(note.querySelectorAll('[data-id="note-link"]'));
      expect(links.map((link) => plain(link))).toEqual([
        "PR 221",
        "run 44971680273"
      ]);
      expect(links.map((link) => link.getAttribute("href"))).toEqual([
        `${BASE}/pull/221`,
        `${BASE}/actions/runs/44971680273`
      ]);
      expect(plain(note.querySelector('[data-id="fix"]'))).toBe(
        EXCEPTION_NOTES[SMOKE].fix
      );
      expect(EXCEPTION_NOTES[SMOKE].finding).toContain("its run page is red");
    });

    it("gives no date in the retest and does not call the drill deny checkable", () => {
      expect(EXCEPTION_NOTES[NOTED].retest).not.toMatch(
        /20\d\d|January|February|March|April|May|June|July|August|September|October|November|December/
      );
      expect(EXCEPTION_NOTES[NOTED].retest).toMatch(/^Later I ran a drill/);
      expect(EXCEPTION_NOTES[NOTED].retest).not.toMatch(/signed/i);
    });

    it("splits a sentence into segments that join back to the sentence", () => {
      const links = EXCEPTION_LINKS[NOTED].fix;
      const segments = linkSegments(EXCEPTION_NOTES[NOTED].fix, links);
      expect(segments.map((segment) => segment.text).join("")).toBe(
        EXCEPTION_NOTES[NOTED].fix
      );
      expect(segments.filter((segment) => segment.isLink)).toHaveLength(3);
      expect(linkSegments("No phrase here", links)).toHaveLength(1);
      expect(linkSegments("Plain", undefined)[0].isLink).toBe(false);
    });

    it("has the four parts in order for the noted run and none for another", () => {
      const parts = exceptionParts(NOTED);
      expect(parts.map((part) => part.key)).toEqual([
        "finding",
        "impact",
        "fix",
        "retest"
      ]);
      parts.forEach((part) => expect(part.text.length).toBeGreaterThan(0));
      expect(exceptionParts("d1")).toBeNull();
      expect(exceptionParts(undefined)).toBeNull();
      expect(exceptionParts("toString")).toBeNull();
    });

    it("is written in the first person with no dash punctuation or semicolon", () => {
      Object.values(EXCEPTION_NOTES).forEach((note) => {
        const all = Object.values(note).join(" ");
        expect(all).not.toMatch(/[–—;]/);
        expect(all).not.toMatch(/ - /);
        expect(all).not.toMatch(/owner/i);
        expect(note.fix).toMatch(/^I /);
        expect(all).not.toMatch(/\sdash\s/);
      });
    });

    it("draws the note under the noted deploy only", async () => {
      const element = await render({
        governedTotal: 2,
        runs: [
          deploy({ runId: NOTED, status: "Failure" }),
          deploy({ runId: "d2", completedAt: "2026-11-19T10:00:00.000Z" })
        ]
      });
      const rows = qa(element, '[data-id="deploy"]');
      expect(rows).toHaveLength(2);
      const note = rows[0].querySelector('[data-id="exception"]');
      expect(note).not.toBeNull();
      expect(note.getAttribute("role")).toBe("note");
      const label = note.querySelector(".exception-label");
      expect(text(label)).toBe("Exception note, written by me");
      expect(note.getAttribute("aria-labelledby")).toBe(label.id);
      expect(plain(note.querySelector('[data-id="finding"]'))).toBe(
        EXCEPTION_NOTES[NOTED].finding
      );
      expect(plain(note.querySelector('[data-id="retest"]'))).toBe(
        EXCEPTION_NOTES[NOTED].retest
      );
      expect(rows[1].querySelector('[data-id="exception"]')).toBeNull();
      expect(text(rows[0].querySelector('[data-id="status"]'))).toBe("Failure");
    });
  });

  describe("the evidence links", () => {
    const BASE =
      "https://github.com/rdbumstead/salesforce-platform-architect-portfolio/releases/download/governance-evidence/";
    const API =
      "https://api.github.com/repos/rdbumstead/salesforce-platform-architect-portfolio/actions/runs/";

    it("validates that a run id is all digits", () => {
      expect(validRunId("44860971341")).toBe("44860971341");
      expect(validRunId(" 12 ")).toBe("12");
      [
        "",
        "d1",
        "12a",
        "1/2",
        "../1",
        "1 2",
        "-1",
        "1.5",
        null,
        undefined,
        5
      ].forEach((value) => expect(validRunId(value)).toBeNull());
    });

    it("builds the file and approval addresses from the run id", () => {
      expect(evidenceUrl("101", "permit")).toBe(`${BASE}101-permit.json`);
      expect(evidenceUrl("101", "env-create")).toBe(
        `${BASE}101-env-create.json`
      );
      expect(approvalsUrl("101")).toBe(`${API}101/approvals`);
      expect(evidenceUrl("x", "permit")).toBeNull();
      expect(approvalsUrl("../x")).toBeNull();
    });

    it("lists permit, gate, verify and approval for a deploy with a permit id", () => {
      const links = evidenceLinks("101", "p-1", "deploy");
      expect(links.map((link) => link.label)).toEqual([
        "Permit",
        "Gate checks",
        "Validation result",
        "Verify result",
        "Approval record"
      ]);
      expect(links.map((link) => link.href)).toEqual([
        `${BASE}101-permit.json`,
        `${BASE}101-gate.json`,
        `${BASE}101-validate.json`,
        `${BASE}101-verify.json`,
        `${API}101/approvals`
      ]);
    });

    it("lists the deny, gate and scratch org files for a drill and no approval record", () => {
      const links = evidenceLinks("202", "d-1", "drill");
      expect(links.map((link) => link.label)).toEqual([
        "Deny",
        "Gate checks",
        "Scratch org created",
        "Scratch org deleted"
      ]);
      expect(links.map((link) => link.href)).toEqual([
        `${BASE}202-permit.json`,
        `${BASE}202-gate.json`,
        `${BASE}202-env-create.json`,
        `${BASE}202-env-delete.json`
      ]);
      // A drill of a rule that reads only the change made no org, so it has no file for one.
      expect(
        evidenceLinks("202", "d-1", "drill", false).map((link) => link.label)
      ).toEqual(["Deny", "Gate checks"]);
    });

    it("shows no evidence file for a deploy with no permit id and keeps its approval record", () => {
      expect(
        evidenceLinks("101", "", "deploy").map((link) => link.label)
      ).toEqual(["Approval record"]);
      expect(evidenceLinks("101", null, "drill")).toEqual([]);
    });

    it("keys a run's links by the step that owns them", () => {
      const files = evidenceFiles(evidenceLinks("101", "p-1", "deploy"));
      expect(Object.keys(files)).toEqual([
        "permit",
        "gate",
        "validate",
        "verify",
        "approval"
      ]);
      expect(evidenceFiles(evidenceLinks("x", "p-1", "deploy"))).toEqual({});
      expect(evidenceFiles(null)).toEqual({});
    });

    it("builds no link when the run id is not all digits", () => {
      ["d1", "", null, "12x", "1/../2"].forEach((id) => {
        expect(evidenceLinks(id, "p-1", "deploy")).toEqual([]);
        expect(evidenceLinks(id, "p-1", "drill")).toEqual([]);
      });
    });

    it("draws each link inside the step that owns it, with the link markup", async () => {
      const element = await render({
        governedTotal: 1,
        runs: [deploy({ runId: "101" })]
      });
      const row = q(element, '[data-id="deploy"]');
      const links = Array.from(row.querySelectorAll('[data-id^="evidence-"]'));
      expect(links.map((link) => link.dataset.id)).toEqual([
        "evidence-approval",
        "evidence-permit",
        "evidence-gate",
        "evidence-validate",
        "evidence-verify"
      ]);
      links.forEach((link) => {
        expect(link.getAttribute("target")).toBe("_blank");
        expect(link.getAttribute("rel")).toBe("noopener noreferrer");
        expect(link.classList.contains("evidence-link")).toBe(true);
      });
      expect(text(links[1])).toBe("Permit, on GitHub, opens in a new tab");
      expect(text(links[3])).toBe(
        "Validation result, on GitHub, opens in a new tab"
      );
      expect(text(links[0])).toBe(
        "Approval record, GitHub API, opens in a new tab"
      );
      expect(row.querySelector('[data-id="run-link"]')).not.toBeNull();
      const stepOf = (id) =>
        row.querySelector(`[data-id="${id}"]`).closest("[data-step]").dataset
          .step;
      expect(stepOf("evidence-approval")).toBe("approval");
      expect(stepOf("evidence-permit")).toBe("permit");
      expect(stepOf("evidence-gate")).toBe("permit");
      expect(stepOf("evidence-validate")).toBe("validate");
      expect(stepOf("run-link")).toBe("deploy");
      expect(stepOf("evidence-verify")).toBe("verify");
    });

    it("draws the five steps in order and says plainly where a proof is missing", async () => {
      const element = await render({
        governedTotal: 1,
        runs: [deploy({ runId: "d1", permitId: "", runUrl: null })]
      });
      const row = q(element, '[data-id="deploy"]');
      expect(
        Array.from(row.querySelectorAll("[data-step]")).map(
          (step) => step.dataset.step
        )
      ).toEqual(["approval", "permit", "validate", "deploy", "verify"]);
      expect(row.querySelector('[data-id^="evidence-"]')).toBeNull();
      [
        "missing-approval",
        "missing-permit",
        "missing-validate",
        "missing-run",
        "missing-verify"
      ].forEach((id) => {
        expect(row.querySelector(`[data-id="${id}"]`)).not.toBeNull();
      });
      expect(text(row.querySelector('[data-id="missing-permit"]'))).toBe(
        "No permit file is linked"
      );
    });

    it("draws a drill's chain stopping at the gate", async () => {
      const element = await render({
        governedTotal: 0,
        runs: [drill({ runId: "202" })]
      });
      const row = q(element, '[data-id="drill"]');
      expect(
        Array.from(row.querySelectorAll("[data-step]")).map(
          (step) => step.dataset.step
        )
      ).toEqual(["change", "scratch", "gate", "stopped"]);
      expect(text(row.querySelector('[data-id="stopped"]'))).toBe(
        "None. A drill never deploys, and a deny gives no permit to deploy with."
      );
      expect(row.querySelector('[data-step="stopped"] a')).toBeNull();
    });

    it("draws no evidence files for a deploy with no permit id or a run id that is not digits", async () => {
      const element = await render({
        governedTotal: 2,
        runs: [
          deploy({ runId: "d1", permitId: null }),
          deploy({
            runId: "102",
            permitId: "",
            completedAt: "2026-11-19T10:00:00.000Z"
          })
        ]
      });
      const rows = qa(element, '[data-id="deploy"]');
      expect(rows[0].querySelector('[data-id^="evidence-"]')).toBeNull();
      const second = Array.from(
        rows[1].querySelectorAll('[data-id^="evidence-"]')
      );
      expect(second.map((link) => link.dataset.id)).toEqual([
        "evidence-approval"
      ]);
    });

    it("draws a drill's four files and no approval record, and no org files for a drill that made no org", async () => {
      const element = await render({
        governedTotal: 0,
        runs: [
          drill({ runId: "202" }),
          drill({
            runId: "203",
            completedAt: "2026-11-20T11:30:00.000Z",
            checks: [{ rule: "analyzer_max_severity", outcome: "fail" }]
          }),
          drill({
            runId: "204",
            completedAt: "2026-11-19T11:30:00.000Z",
            checks: [{ rule: "destructive_needs_label", outcome: "fail" }]
          })
        ]
      });
      const [row, ...noOrg] = qa(element, '[data-id="drill"]');
      expect(text(row.querySelector('[data-id="scratch-text"]'))).toBe(
        "Created for the drill, then deleted"
      );
      expect(noOrg).toHaveLength(2);
      noOrg.forEach((item) => {
        expect(text(item.querySelector('[data-id="scratch-text"]'))).toBe(
          "None. This check reads only the change, so the drill needed no org"
        );
        expect(
          Array.from(item.querySelectorAll('[data-id^="evidence-"]')).map(
            (link) => link.dataset.id
          )
        ).toEqual(["evidence-permit", "evidence-gate"]);
        expect(item.querySelector('[data-id="missing-scratch"]')).toBeNull();
      });
      const links = Array.from(row.querySelectorAll('[data-id^="evidence-"]'));
      expect(links.map((link) => link.dataset.id)).toEqual([
        "evidence-env-create",
        "evidence-env-delete",
        "evidence-permit",
        "evidence-gate"
      ]);
      expect(text(links[2])).toBe("Deny, on GitHub, opens in a new tab");
      expect(row.querySelector('[data-id="evidence-approval"]')).toBeNull();
    });

    it("says the drills ran against a scratch org and never against production", async () => {
      const element = await render({ governedTotal: 0, runs: [drill()] });
      const lead = text(q(element, '[data-id="drills-lead"]'));
      expect(lead).toContain("scratch org that I created and deleted for it");
      expect(lead).toContain("no org when the check reads only the change");
      expect(lead).toContain("production was never its target");
      expect(lead).not.toMatch(/signed/i);
    });
  });

  describe("the record rows", () => {
    let originalScroll;
    let zoneSpy;

    beforeEach(() => {
      originalScroll = window.HTMLElement.prototype.scrollIntoView;
      window.HTMLElement.prototype.scrollIntoView = jest.fn();
      zoneSpy = pinZone(PINNED_ZONE);
    });

    afterEach(() => {
      zoneSpy.mockRestore();
      window.HTMLElement.prototype.scrollIntoView = originalScroll;
      window.location.hash = "";
    });

    const manyDeploys = (n) =>
      Array.from({ length: n }, (_, i) =>
        deploy({
          runId: `r${i + 1}`,
          permitId: `p${i + 1}`,
          completedAt: new Date(Date.UTC(2026, 10, 30 - i, 12)).toISOString()
        })
      );

    it("draws every deploy and every drill as a native details row, with only the newest deploy open", async () => {
      const element = await render({
        governedTotal: 3,
        runs: [...manyDeploys(3), drill()]
      });
      const folds = qa(element, '[data-id="run-fold"]');
      expect(folds).toHaveLength(4);
      folds.forEach((fold) => expect(fold.tagName).toBe("DETAILS"));
      expect(folds.map((fold) => fold.open)).toEqual([
        true,
        false,
        false,
        false
      ]);
      folds.forEach((fold) => {
        expect(fold.firstElementChild.tagName).toBe("SUMMARY");
      });
    });

    it("keeps the chain of a closed row in the DOM, so its text can be found", async () => {
      const element = await render({
        governedTotal: 2,
        runs: manyDeploys(2)
      });
      const second = qa(element, '[data-id="run-fold"]')[1];
      expect(second.open).toBe(false);
      expect(second.querySelectorAll("[data-step]")).toHaveLength(5);
    });

    it("puts the date, result, commit, run id, approver, tests and coverage in a deploy summary as plain text", async () => {
      const element = await render({ governedTotal: 1, runs: [deploy()] });
      const summary = q(element, '[data-id="run-summary"]');
      expect(text(summary)).toBe(
        "Nov 20, 2026, 4:40 PM EST Success a1b2c3d Run d1 Approver seed-owner 1,687 run, 0 failed 99.1% coverage"
      );
      expect(summary.querySelector("a")).toBeNull();
      expect(text(summary.querySelector('[data-id="status"]'))).toBe("Success");
    });

    it("says not recorded in a summary for a missing approver, commit or run id", async () => {
      const element = await render({
        governedTotal: 1,
        runs: [
          deploy({
            approver: null,
            commitSha: null,
            runId: null,
            validateTestsRun: null,
            validateCoverage: null
          })
        ]
      });
      const summary = text(q(element, '[data-id="run-summary"]'));
      expect(summary).toContain("not recorded");
      expect(summary).toContain("Approver not recorded");
      expect(summary).not.toContain("coverage");
    });

    it("puts a drill's date, result, commit, run id and failed check in its summary, closed", async () => {
      const element = await render({ governedTotal: 1, runs: [drill()] });
      const fold = q(element, '[data-id="run-fold"]');
      expect(fold.open).toBe(false);
      expect(text(fold.querySelector('[data-id="run-summary"]'))).toBe(
        "Nov 21, 2026, 6:30 AM EST Denied a1b2c3d Run x1 Failed check coverage_min"
      );
    });

    it("marks the rows that have an exception note and keeps the note in the row", async () => {
      const element = await render({
        governedTotal: 3,
        runs: [
          deploy({ runId: "d1" }),
          deploy({ runId: "44971680225" }),
          deploy({ runId: "44860971341" })
        ]
      });
      const folds = qa(element, '[data-id="run-fold"]');
      expect(qa(element, '[data-id="summary-exception"]')).toHaveLength(2);
      expect(
        folds[0].querySelector('[data-id="summary-exception"]')
      ).toBeNull();
      expect(
        text(folds[1].querySelector('[data-id="summary-exception"]'))
      ).toBe("Exception note");
      expect(folds[1].querySelector('[data-id="exception"]')).not.toBeNull();
    });

    it("says it shows the newest N of the total, and links the evidence release, when the list is partial", async () => {
      const element = await render({
        governedTotal: 230,
        runs: manyDeploys(3)
      });
      const note = q(element, '[data-id="partial-note"]');
      expect(text(note)).toContain(
        "Showing the newest 3 of 230 governed deploys."
      );
      const link = note.querySelector('[data-id="partial-release-link"]');
      expect(link.getAttribute("href")).toBe(EVIDENCE_RELEASE_URL);
      expect(link.getAttribute("target")).toBe("_blank");
      expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    });

    it("draws no partial note when every governed deploy is drawn, or when the total is unreadable", async () => {
      const full = await render({ governedTotal: 3, runs: manyDeploys(3) });
      expect(q(full, '[data-id="partial-note"]')).toBeNull();
      const unread = await render({
        governedTotal: null,
        runs: manyDeploys(3)
      });
      expect(q(unread, '[data-id="partial-note"]')).toBeNull();
    });

    it("draws 200 deploys without a cap in the page", async () => {
      const element = await render({
        governedTotal: 200,
        runs: manyDeploys(200)
      });
      expect(qa(element, '[data-id="deploy"]')).toHaveLength(200);
      expect(qa(element, '[data-id="run-fold"][open]')).toHaveLength(1);
    });

    const manyDrills = (n) =>
      Array.from({ length: n }, (_, i) =>
        drill({
          runId: `x${i + 1}`,
          permitId: `deny-${i + 1}`,
          completedAt: new Date(Date.UTC(2026, 10, 30 - i, 6)).toISOString()
        })
      );

    describe.each([
      [0, 0, []],
      [1, 0, []],
      [5, 0, []],
      [6, 1, ["Show 1 older deploy"]],
      [25, 20, ["Show 20 older deploys"]]
    ])("the deploy fold with %i deploys", (total, older, labels) => {
      it("folds only the deploys after the newest five", async () => {
        const element = await render({
          governedTotal: total,
          runs: manyDeploys(total)
        });
        expect(qa(element, '[data-id="deploy"]')).toHaveLength(total);
        expect(
          qa(element, '[data-id="deploys"] > [data-id="deploy"]')
        ).toHaveLength(Math.min(total, 5));
        const folds = qa(element, '[data-id="older-deploys-fold"]');
        expect(folds.map((fold) => text(fold.firstElementChild))).toEqual(
          labels
        );
        folds.forEach((fold) => {
          expect(fold.tagName).toBe("DETAILS");
          expect(fold.open).toBe(false);
          expect(fold.firstElementChild.tagName).toBe("SUMMARY");
          expect(fold.querySelectorAll('[data-id="deploy"]')).toHaveLength(
            older
          );
        });
        expect(qa(element, '[data-id="run-fold"][open]')).toHaveLength(
          Math.min(total, 1)
        );
      });
    });

    it("says no deploy is on record, with no fold, for 0 deploys", async () => {
      const element = await render({ governedTotal: 0, runs: [] });
      expect(q(element, '[data-id="no-deploys"]')).not.toBeNull();
      expect(q(element, '[data-id="older-deploys-fold"]')).toBeNull();
    });

    it("keeps the totals and the newest line true with a fold", async () => {
      const element = await render({
        governedTotal: 230,
        runs: manyDeploys(25)
      });
      expect(text(q(element, '[data-id="total-value"]'))).toBe("230");
      expect(text(q(element, '[data-id="partial-note"]'))).toContain(
        "Showing the newest 25 of 230 governed deploys."
      );
    });

    describe.each([
      [0, 0, []],
      [3, 0, []],
      [4, 1, ["Show 1 older drill"]],
      [7, 4, ["Show 4 older drills"]]
    ])("the drill fold with %i drills", (total, older, labels) => {
      it("folds only the drills after the newest three", async () => {
        const element = await render({
          governedTotal: 1,
          runs: manyDrills(total)
        });
        expect(qa(element, '[data-id="drill"]')).toHaveLength(total);
        expect(
          qa(element, '[data-id="drills"] > [data-id="drill"]')
        ).toHaveLength(Math.min(total, 3));
        const folds = qa(element, '[data-id="older-drills-fold"]');
        expect(folds.map((fold) => text(fold.firstElementChild))).toEqual(
          labels
        );
        folds.forEach((fold) => {
          expect(fold.tagName).toBe("DETAILS");
          expect(fold.open).toBe(false);
          expect(fold.firstElementChild.tagName).toBe("SUMMARY");
          expect(fold.querySelectorAll('[data-id="drill"]')).toHaveLength(
            older
          );
        });
      });
    });

    it("opens the older fold as well as the row when the tour's link sits behind it", async () => {
      Element.prototype.scrollIntoView = jest.fn();
      const runs = manyDeploys(6).map((run, i) => {
        const noLink = i < 5;
        return { ...run, runUrl: noLink ? null : run.runUrl };
      });
      const element = await render({ governedTotal: 6, runs });
      const fold = q(element, '[data-id="older-deploys-fold"]');
      expect(fold.open).toBe(false);
      expect(showMe("F")).toBe(true);
      expect(fold.open).toBe(true);
      expect(fold.querySelector('[data-id="run-fold"]').open).toBe(true);
    });

    it("opens the row that holds the tour's run link before it shows it", async () => {
      Element.prototype.scrollIntoView = jest.fn();
      const element = await render({
        governedTotal: 2,
        runs: [deploy({ runUrl: null }), deploy({ runId: "b" })]
      });
      const folds = qa(element, '[data-id="run-fold"]');
      expect(folds[1].open).toBe(false);
      expect(showMe("F")).toBe(true);
      expect(folds[1].open).toBe(true);
    });

    it("scrolls to the record heading and focuses it once the record is drawn, when the address names it", async () => {
      window.location.hash = RECORD_HASH;
      const element = create();
      await flushPromises();
      expect(
        window.HTMLElement.prototype.scrollIntoView
      ).not.toHaveBeenCalled();
      getGovernanceEvidence.emit({ governedTotal: 1, runs: [deploy()] });
      await flushPromises();
      const heading = q(element, '[data-id="record-heading"]');
      expect(window.HTMLElement.prototype.scrollIntoView).toHaveBeenCalledTimes(
        1
      );
      expect(element.shadowRoot.activeElement).toBe(heading);
      expect(heading.getAttribute("tabindex")).toBe("-1");
    });

    it("scrolls on a later change to the hash, and not for any other hash", async () => {
      window.location.hash = "#elsewhere";
      const element = await render({ governedTotal: 1, runs: [deploy()] });
      expect(
        window.HTMLElement.prototype.scrollIntoView
      ).not.toHaveBeenCalled();
      window.location.hash = RECORD_HASH;
      window.dispatchEvent(new CustomEvent("hashchange"));
      expect(window.HTMLElement.prototype.scrollIntoView).toHaveBeenCalledTimes(
        1
      );
      expect(element.shadowRoot.activeElement).toBe(
        q(element, '[data-id="record-heading"]')
      );
    });

    it("tells the page once the record is drawn, and stops listening for the hash after it leaves", async () => {
      const heard = jest.fn();
      document.addEventListener(RECORD_DRAWN_EVENT, heard);
      const element = await render({ governedTotal: 1, runs: [deploy()] });
      expect(heard).toHaveBeenCalledTimes(1);
      document.removeEventListener(RECORD_DRAWN_EVENT, heard);
      document.body.removeChild(element);
      window.location.hash = RECORD_HASH;
      window.dispatchEvent(new CustomEvent("hashchange"));
      expect(
        window.HTMLElement.prototype.scrollIntoView
      ).not.toHaveBeenCalled();
    });

    it("no longer draws the passage on checking a permit, which lives in the story", async () => {
      const element = await render({ governedTotal: 1, runs: [deploy()] });
      expect(q(element, '[data-id="permit-check"]')).toBeNull();
    });
  });

  describe("the template and styles", () => {
    const read = (name) => readFileSync(join(__dirname, "..", name), "utf8");

    it("uses only design tokens for colour", () => {
      const css = read("governanceEvidence.css").replace(
        /\/\*[\s\S]*?\*\//g,
        ""
      );
      expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
      expect(css).not.toMatch(/\brgba?\(/);
    });

    it("has no dash punctuation or semicolon in the page copy", () => {
      const template = read("governanceEvidence.html")
        .replace(/&#32;/g, " ")
        .replace(/<[^>]*>/g, " ");
      expect(template).not.toMatch(/[–—;]/);
      expect(template).not.toMatch(/ - /);
    });

    it("names no client, employer or org", () => {
      const template = read("governanceEvidence.html").toLowerCase();
      ["telus", "00dfj", "0afhp"].forEach((name) => {
        expect(template).not.toContain(name);
      });
    });
  });
});

describe("c-governance-evidence contents pills", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
  });

  const mountForJump = () => render({ governedTotal: 1, runs: [deploy()] });

  it("scrolls to and focuses the record section when a pill asks for it", async () => {
    const element = await mountForJump();
    const target = element.shadowRoot.querySelector('[data-section="record"]');
    expect(target).not.toBeNull();
    target.scrollIntoView = jest.fn();
    const focus = jest.spyOn(target, "focus");
    expect(jumpTo("record")).toBe(true);
    expect(target.scrollIntoView).toHaveBeenCalledWith(
      expect.objectContaining({ block: "start" })
    );
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
    expect(target.getAttribute("tabindex")).toBe("-1");
  });

  it("stops listening for a jump once it is removed", async () => {
    const element = await mountForJump();
    const target = element.shadowRoot.querySelector('[data-section="record"]');
    target.scrollIntoView = jest.fn();
    document.body.removeChild(element);
    jumpTo("record");
    expect(target.scrollIntoView).not.toHaveBeenCalled();
  });
});

describe("c-governance-evidence count up", () => {
  const originalObserver = window.IntersectionObserver;
  const originalFrame = window.requestAnimationFrame;
  let observers;
  let frames;

  beforeEach(() => {
    observers = [];
    frames = [];
    window.IntersectionObserver = jest.fn((callback) => {
      const observer = { callback, observe: jest.fn(), disconnect: jest.fn() };
      observers.push(observer);
      return observer;
    });
    window.requestAnimationFrame = jest.fn((fn) => {
      frames.push(fn);
      return frames.length;
    });
    window.cancelAnimationFrame = jest.fn();
    window.scrollY = 400;
  });

  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    window.IntersectionObserver = originalObserver;
    window.requestAnimationFrame = originalFrame;
    window.scrollY = 0;
    jest.clearAllMocks();
  });

  it("counts both tiles up over the real numbers, which stay in the markup", async () => {
    const element = await render({
      governedTotal: 1234,
      runs: [deploy(), drill()]
    });
    const tiles = q(element, '[data-id="stat-tiles"]');
    expect(observers[0].observe).toHaveBeenCalledWith(tiles);
    expect(q(element, ".count-live")).toBeNull();
    observers[0].callback([{ isIntersecting: true }]);
    frames.shift()(0);
    frames.shift()(300);
    await flushPromises();
    const total = q(element, '[data-id="total-value"]');
    expect(total.querySelector(".count-final").textContent).toBe("1,234");
    expect(total.querySelector(".count-final").className).toContain(
      "count-hidden"
    );
    const live = total.querySelector(".count-live");
    expect(live.getAttribute("aria-hidden")).toBe("true");
    expect(Number(live.textContent.replace(/,/g, ""))).toBeLessThan(1234);
    expect(
      q(element, '[data-id="drill-tile-value"] .count-live')
    ).not.toBeNull();
    frames.shift()(2000);
    await flushPromises();
    expect(q(element, ".count-live")).toBeNull();
    expect(text(total)).toBe("1,234");
  });

  it("does not count under reduced motion", async () => {
    const originalMatchMedia = window.matchMedia;
    window.matchMedia = jest.fn(() => ({ matches: true }));
    await render({ governedTotal: 3, runs: [deploy()] });
    expect(observers).toHaveLength(0);
    window.matchMedia = originalMatchMedia;
  });
});
