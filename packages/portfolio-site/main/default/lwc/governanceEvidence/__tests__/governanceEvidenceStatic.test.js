/**
 * @description       : Unit tests for governanceEvidence on the static site, where c/siteHost says
 *                      IS_STATIC. The list is read at build time, and the page says so.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @Created           : 11/21/2026
 **/
import { createElement } from "@lwc/engine-dom";
import GovernanceEvidence from "c/governanceEvidence";
import getGovernanceEvidence from "@salesforce/apex/GovernanceController.getGovernanceEvidence";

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

jest.mock("c/siteHost", () => ({ __esModule: true, IS_STATIC: true }), {
  virtual: true
});

describe("c-governance-evidence on the static site", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
  });

  const deploys = (n) =>
    Array.from({ length: n }, (_, i) => ({
      runId: `r${i + 1}`,
      runUrl: `https://github.com/seed-owner/sample-repo/actions/runs/${i + 1}`,
      commitSha: "a1b2c3d4e5f6a7b8c9d0a1b2c3d4e5f6a7b8c9d0",
      completedAt: new Date(Date.UTC(2026, 10, 30 - i, 12)).toISOString(),
      workflow: "deploy",
      status: "Success",
      permitId: `p${i + 1}`,
      approver: "seed-owner",
      checks: []
    }));
  const drills = (n) =>
    Array.from({ length: n }, (_, i) => ({
      runId: `x${i + 1}`,
      runUrl: `https://github.com/seed-owner/sample-repo/actions/runs/${i + 100}`,
      commitSha: "a1b2c3d4e5f6a7b8c9d0a1b2c3d4e5f6a7b8c9d0",
      completedAt: new Date(Date.UTC(2026, 10, 30 - i, 6)).toISOString(),
      workflow: "drill",
      status: "Denied",
      permitId: `deny-${i + 1}`,
      approver: null,
      checks: [{ rule: "coverage_min", outcome: "fail" }]
    }));
  const draw = async (runs) => {
    const element = createElement("c-governance-evidence", {
      is: GovernanceEvidence
    });
    document.body.appendChild(element);
    getGovernanceEvidence.emit({ governedTotal: runs.length, runs });
    await new Promise((resolve) => process.nextTick(resolve));
    return element;
  };

  it.each([
    [0, []],
    [1, []],
    [5, []],
    [6, ["Show 1 older deploy"]],
    [25, ["Show 20 older deploys"]]
  ])("folds the deploys after the newest five, for %i", async (n, labels) => {
    const element = await draw(deploys(n));
    const folds = Array.from(
      element.shadowRoot.querySelectorAll('[data-id="older-deploys-fold"]')
    );
    expect(
      element.shadowRoot.querySelectorAll('[data-id="deploy"]')
    ).toHaveLength(n);
    expect(
      folds.map((fold) => fold.firstElementChild.textContent.trim())
    ).toEqual(labels);
    folds.forEach((fold) => {
      expect(fold.tagName).toBe("DETAILS");
      expect(fold.firstElementChild.tagName).toBe("SUMMARY");
      expect(fold.hasAttribute("open")).toBe(false);
    });
    // Each row is drawn by its own component, with its own details element and summary.
    const rows = Array.from(
      element.shadowRoot.querySelectorAll('[data-id="run-row"]')
    );
    expect(rows).toHaveLength(n);
    rows.forEach((row) => {
      const fold = row.shadowRoot.querySelector('[data-id="run-fold"]');
      expect(fold.tagName).toBe("DETAILS");
      expect(fold.firstElementChild.tagName).toBe("SUMMARY");
    });
  });

  it.each([
    [0, []],
    [3, []],
    [4, ["Show 1 older drill"]]
  ])("folds the drills after the newest three, for %i", async (n, labels) => {
    const element = await draw(drills(n));
    const folds = Array.from(
      element.shadowRoot.querySelectorAll('[data-id="older-drills-fold"]')
    );
    expect(
      element.shadowRoot.querySelectorAll('[data-id="drill"]')
    ).toHaveLength(n);
    expect(
      folds.map((fold) => fold.firstElementChild.textContent.trim())
    ).toEqual(labels);
    folds.forEach((fold) => {
      expect(fold.tagName).toBe("DETAILS");
      expect(fold.firstElementChild.tagName).toBe("SUMMARY");
    });
    const rows = Array.from(
      element.shadowRoot.querySelectorAll('[data-id="run-row"]')
    );
    expect(rows).toHaveLength(n);
    rows.forEach((row) => {
      const fold = row.shadowRoot.querySelector('[data-id="run-fold"]');
      expect(fold.tagName).toBe("DETAILS");
      expect(fold.hasAttribute("open")).toBe(false);
    });
  });

  it("says the list is as of the last build", async () => {
    const element = createElement("c-governance-evidence", {
      is: GovernanceEvidence
    });
    document.body.appendChild(element);
    getGovernanceEvidence.emit({ governedTotal: 1, runs: [] });
    await new Promise((resolve) => process.nextTick(resolve));
    const note = element.shadowRoot.querySelector('[data-id="static-note"]');
    expect(note.textContent.replace(/\s+/g, " ").trim()).toBe(
      "This list is read when the site is built, so it is as of the last build and can trail the newest deploy."
    );
  });
});
