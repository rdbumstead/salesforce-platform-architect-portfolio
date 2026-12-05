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
  PERMIT_CHECK_HASH,
  PERMIT_CHECK_COMMAND,
  PERMIT_PAYLOAD_FILE,
  PERMIT_BUNDLE_FILE,
  EVIDENCE_RELEASE_URL,
  PERMIT_GUIDE_URL
} from "c/governanceEvidence";
import getGovernanceEvidence from "@salesforce/apex/GovernanceController.getGovernanceEvidence";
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

function create() {
  const element = createElement("c-governance-evidence", {
    is: GovernanceEvidence
  });
  document.body.appendChild(element);
  return element;
}

const q = (element, selector) => element.shadowRoot.querySelector(selector);
const qa = (element, selector) =>
  Array.from(element.shadowRoot.querySelectorAll(selector));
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

  it("formats a whole total and refuses anything else", () => {
    expect(countText(1234)).toBe("1,234");
    expect(countText(0)).toBe("0");
    [null, undefined, "7", 1.5, -1, NaN].forEach((value) => {
      expect(countText(value)).toBeNull();
    });
  });

  it("formats coverage to one decimal and gives nothing for a missing figure", () => {
    expect(coverageText(99.14)).toBe("99.1% coverage");
    expect(coverageText(100)).toBe("100% coverage");
    [null, undefined, "80", NaN, -1, 101].forEach((value) => {
      expect(coverageText(value)).toBe("");
    });
  });

  it("formats the tests, with and without a failed count, and gives nothing for a missing run count", () => {
    expect(testsText(1687, 0)).toBe("1687 run, 0 failed");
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
      "1687 run, 0 failed"
    );
    expect(text(row.querySelector('[data-id="coverage"]'))).toBe(
      "99.1% coverage"
    );
    expect(text(q(element, '[data-id="validate-note"]'))).toContain(
      "from the validation I ran in production before that deploy"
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
      "1687 run, 0 failed"
    );
    expect(text(rows[1].querySelector('[data-id="coverage"]'))).toBe(
      "99.1% coverage"
    );
    expect(text(q(element, "section"))).not.toMatch(/120 passed|86.4|122 run/);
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
      expect(anchors[0].getAttribute("data-id")).toBe("run-link");
      expect(showMe("F")).toBe(true);
      expect(scrolled).toHaveBeenCalledTimes(1);
      expect(element.shadowRoot.activeElement).toBe(anchors[0]);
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

    it("draws a drill's four files and no approval record", async () => {
      const element = await render({
        governedTotal: 0,
        runs: [drill({ runId: "202" })]
      });
      const row = q(element, '[data-id="drill"]');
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
      expect(lead).toContain("production was never its target");
      expect(lead).not.toMatch(/signed/i);
    });
  });

  describe("checking a permit yourself", () => {
    const GUIDE = join(
      __dirname,
      "..",
      "..",
      "..",
      "..",
      "..",
      "..",
      "..",
      "docs",
      "guides",
      "05-Maintenance-Guide.md"
    );
    const passage = (element) => q(element, '[data-id="permit-check"]');
    let originalScroll;

    beforeEach(() => {
      originalScroll = window.HTMLElement.prototype.scrollIntoView;
      window.HTMLElement.prototype.scrollIntoView = jest.fn();
    });

    afterEach(() => {
      window.HTMLElement.prototype.scrollIntoView = originalScroll;
      window.location.hash = "";
    });

    it("copies the cosign command and the file names exactly from the Maintenance Guide", () => {
      const guide = readFileSync(GUIDE, "utf8");
      const section = guide.slice(
        guide.indexOf("**Checking a PERMIT with cosign.**")
      );
      expect(section.length).toBeLessThan(guide.length);
      expect(section).toContain(`\`${PERMIT_CHECK_COMMAND}\``);
      expect(section).toContain(`\`${PERMIT_PAYLOAD_FILE}\``);
      expect(section).toContain(`\`${PERMIT_BUNDLE_FILE}\``);
      expect(section).toContain(
        "Runs from before the move to `v1.5.0` have no payload or bundle file."
      );
      expect(guide).toContain(
        "### 3.13 Operating the GlassOps Production Deploy"
      );
      expect(PERMIT_GUIDE_URL).toBe(
        "https://github.com/rdbumstead/salesforce-platform-architect-portfolio/blob/main/docs/guides/05-Maintenance-Guide.md#313-operating-the-glassops-production-deploy"
      );
      expect(EVIDENCE_RELEASE_URL).toBe(
        "https://github.com/rdbumstead/salesforce-platform-architect-portfolio/releases/tag/governance-evidence"
      );
    });

    it("says which files to download, shows the command, what a pass proves and which deploys it covers", async () => {
      const element = await render({ governedTotal: 1, runs: [deploy()] });
      const block = passage(element);
      expect(text(block.querySelector('[data-id="check-heading"]'))).toBe(
        "Check a permit yourself"
      );
      expect(text(block.querySelector('[data-id="check-files"]'))).toBe(
        "Since this site moved to GlassOps v1.5.0 on December 5, 2026, every governed deploy puts two files on my public evidence release, on GitHub, opens in a new tab. <run>-permit.payload.json holds the exact bytes the gate signed, and <run>-permit.sigstore.json is the Sigstore bundle with the signature. Here <run> is the deploy's run id, the number after /runs/ in its run link, followed by a hyphen and the attempt number from a second attempt on. Download both and run this with cosign:"
      );
      expect(block.querySelector('[data-id="check-command"]').textContent).toBe(
        PERMIT_CHECK_COMMAND
      );
      expect(text(block.querySelector('[data-id="check-pass"]'))).toBe(
        "A pass prints Verified OK. It proves my deploy workflow on main signed that permit and not one byte of it has changed since. A changed file, or a signature from any other workflow or branch, fails."
      );
      expect(text(block.querySelector('[data-id="check-scope"]'))).toBe(
        "Deploys from before the move to v1.5.0 have no such files, so they cannot be checked this way. Neither can the drills, which sign with a throwaway key made in the run. The full steps are in my Maintenance Guide, on GitHub, opens in a new tab."
      );
      const release = block.querySelector('[data-id="check-release-link"]');
      const guide = block.querySelector('[data-id="check-guide-link"]');
      expect(release.getAttribute("href")).toBe(EVIDENCE_RELEASE_URL);
      expect(guide.getAttribute("href")).toBe(PERMIT_GUIDE_URL);
      [release, guide].forEach((link) => {
        expect(link.getAttribute("target")).toBe("_blank");
        expect(link.getAttribute("rel")).toBe("noopener noreferrer");
      });
    });

    it("comes after the drills, and stays when the read is loading or fails", async () => {
      const loading = create();
      expect(passage(loading)).not.toBeNull();
      getGovernanceEvidence.error();
      await flushPromises();
      expect(q(loading, '[data-id="error"]')).not.toBeNull();
      expect(passage(loading)).not.toBeNull();
      const element = await render({ governedTotal: 1, runs: [drill()] });
      const drills = q(element, '[data-id="drills"]');
      expect(
        drills.compareDocumentPosition(passage(element)) &
          Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy();
    });

    it("scrolls to the passage and focuses its heading once the record is drawn, when the address names it", async () => {
      window.location.hash = PERMIT_CHECK_HASH;
      const element = create();
      await flushPromises();
      expect(
        window.HTMLElement.prototype.scrollIntoView
      ).not.toHaveBeenCalled();
      getGovernanceEvidence.emit({ governedTotal: 1, runs: [deploy()] });
      await flushPromises();
      const heading = q(element, '[data-id="check-heading"]');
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
      window.location.hash = PERMIT_CHECK_HASH;
      window.dispatchEvent(new CustomEvent("hashchange"));
      expect(window.HTMLElement.prototype.scrollIntoView).toHaveBeenCalledTimes(
        1
      );
      expect(element.shadowRoot.activeElement).toBe(
        q(element, '[data-id="check-heading"]')
      );
    });

    it("stops listening for the hash once it leaves the page", async () => {
      const element = await render({ governedTotal: 1, runs: [deploy()] });
      document.body.removeChild(element);
      window.location.hash = PERMIT_CHECK_HASH;
      window.dispatchEvent(new CustomEvent("hashchange"));
      expect(
        window.HTMLElement.prototype.scrollIntoView
      ).not.toHaveBeenCalled();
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
