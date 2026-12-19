/**
 * @description       : Unit tests for governanceRunRow. The tests read the row's shadow root.
 *                      A deploy row and a drill row each draw one native details element with a
 *                      summary and the chain under it, and open() and focus() open the row.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @Created           : 12/19/2026
 **/
import { createElement } from "@lwc/engine-dom";
import GovernanceRunRow from "c/governanceRunRow";
import { runView } from "c/governanceEvidence";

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

const SHA = "a1b2c3d4e5f6a7b8c9d0a1b2c3d4e5f6a7b8c9d0";

function mount(run, kind) {
  const element = createElement("c-governance-run-row", {
    is: GovernanceRunRow
  });
  element.run = run;
  element.kind = kind;
  document.body.appendChild(element);
  return element;
}

describe("c-governance-run-row", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
  });

  it("draws a deploy as a details element with a summary and five steps", () => {
    const view = runView(
      {
        runId: "d1",
        runUrl: "https://github.com/seed-owner/sample-repo/actions/runs/101",
        commitSha: SHA,
        completedAt: "2026-11-20T21:40:00.000Z",
        workflow: "deploy",
        status: "Success",
        permitId: "p1",
        approver: "seed-owner",
        checks: []
      },
      0
    );
    view.isOpen = true;
    const element = mount(view, "deploy");
    const fold = element.shadowRoot.querySelector('[data-id="run-fold"]');
    expect(fold.tagName).toBe("DETAILS");
    expect(fold.firstElementChild.tagName).toBe("SUMMARY");
    expect(fold.open).toBe(true);
    expect(fold.querySelectorAll("[data-step]")).toHaveLength(5);
  });

  it("opens its details element with open(), and focuses the run link with focus()", () => {
    const view = runView(
      {
        runId: "d1",
        runUrl: "https://github.com/seed-owner/sample-repo/actions/runs/101",
        commitSha: SHA,
        completedAt: "2026-11-20T21:40:00.000Z",
        workflow: "deploy",
        status: "Success",
        permitId: "p1",
        approver: "seed-owner",
        checks: []
      },
      1
    );
    const element = mount(view, "deploy");
    const fold = element.shadowRoot.querySelector('[data-id="run-fold"]');
    expect(fold.open).toBe(false);
    element.open();
    expect(fold.open).toBe(true);
    fold.open = false;
    element.focus();
    expect(fold.open).toBe(true);
    expect(element.shadowRoot.activeElement).toBe(
      element.shadowRoot.querySelector('[data-id="run-link"]')
    );
  });

  it("draws a drill as a closed details element that stops before a deploy", () => {
    const view = runView(
      {
        runId: "x1",
        runUrl: "https://github.com/seed-owner/sample-repo/actions/runs/202",
        commitSha: SHA,
        completedAt: "2026-11-21T11:30:00.000Z",
        workflow: "drill",
        status: "Denied",
        permitId: "deny-1",
        approver: null,
        checks: [{ rule: "coverage_min", outcome: "fail" }]
      },
      0
    );
    const element = mount(view, "drill");
    const fold = element.shadowRoot.querySelector('[data-id="run-fold"]');
    expect(fold.tagName).toBe("DETAILS");
    expect(fold.firstElementChild.tagName).toBe("SUMMARY");
    expect(fold.open).toBe(false);
    expect(
      element.shadowRoot.querySelector('[data-id="stopped"]')
    ).not.toBeNull();
  });
});
