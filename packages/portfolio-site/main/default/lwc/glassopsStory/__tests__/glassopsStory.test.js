/**
 * @description       : Unit tests for glassopsStory: the links as buttons, the six step chain
 *                      with the gate marked, the three sections in order, the permit wording,
 *                      the reasons for Go in one place, the number tiles (live from the evidence
 *                      read, fixed from the copy, and no zero or tile for a read that fails), the
 *                      line under the tiles, and the text rules (no client, employer, org, deploy,
 *                      vendor product, private note or toolkit name, no dash or semicolon).
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @Created           : 11/20/2026
 **/
import { readFileSync } from "fs";
import { join } from "path";
import { createElement } from "@lwc/engine-dom";
import { showMe } from "c/tourShowMe";
import GlassopsStory, {
  REPO_URL,
  DOCS_URL,
  MARKETPLACE_URL,
  RELEASES_URL,
  PERMIT_CHECK_HASH,
  STEPS,
  latestDeploy,
  latestValue,
  countText,
  lastTestedDeploy,
  liveStats,
  liveNoteText,
  pinnedVersion,
  pinSentence,
  PERMIT_CHECKS_BASE,
  TOOL_SIZE_BASE
} from "c/glassopsStory";
import { jumpTo } from "c/sectionJump";
import { EVIDENCE_RELEASE_URL } from "c/governanceEvidence";
import getGovernanceEvidence from "@salesforce/apex/GovernanceController.getGovernanceEvidence";
import getBuildCounts from "@salesforce/apex/ProjectCardController.getBuildCounts";

jest.mock(
  "@salesforce/apex/ProjectCardController.getBuildCounts",
  () => {
    const { createApexTestWireAdapter } = require("@salesforce/sfdx-lwc-jest");
    return { default: createApexTestWireAdapter(jest.fn()) };
  },
  { virtual: true }
);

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

function deploy(overrides = {}) {
  return {
    runId: "101",
    completedAt: "2026-12-04T15:00:00.000Z",
    workflow: "deploy",
    status: "Success",
    validateTestsRun: 1737,
    validateTestsFailed: 0,
    validateCoverage: 99.14,
    ...overrides
  };
}

function drill(overrides = {}) {
  return {
    runId: "201",
    completedAt: "2026-11-21T11:30:00.000Z",
    workflow: "drill",
    status: "Denied",
    ...overrides
  };
}

const EVIDENCE = {
  governedTotal: 26,
  runs: [
    deploy(),
    deploy({
      runId: "100",
      completedAt: "2026-12-03T15:00:00.000Z",
      validateTestsRun: 1700
    }),
    drill(),
    drill({ runId: "202" }),
    drill({ runId: "203" })
  ]
};

function create() {
  const element = createElement("c-glassops-story", { is: GlassopsStory });
  document.body.appendChild(element);
  return element;
}

const flush = () => Promise.resolve();
const q = (element, selector) => element.shadowRoot.querySelector(selector);
const qa = (element, selector) =>
  Array.from(element.shadowRoot.querySelectorAll(selector));
const text = (node) => node.textContent.replace(/\s+/g, " ").trim();
const tiles = (element) =>
  qa(element, ".stat").map((tile) => ({
    key: tile.dataset.stat,
    value: text(tile.querySelector("dd")),
    label: text(tile.querySelector("dt"))
  }));

describe("c-glassops-story", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
  });

  it("draws the chain, then Context, Approach and Outcome, in order", () => {
    const element = create();
    expect(qa(element, "h2.section-heading").map(text)).toEqual([
      "How a change reaches production",
      "Context",
      "Approach",
      "Outcome"
    ]);
    qa(element, "section").forEach((section) => {
      expect(section.getAttribute("aria-labelledby")).toBe(
        section.querySelector("h2").id
      );
    });
  });

  it("defines permit and quick deploy under the chain heading, and names TypeScript in the Go reasons", () => {
    const element = create();
    const sub = element.shadowRoot
      .querySelector(".chain-sub")
      .textContent.replace(/\s+/g, " ");
    expect(sub).toContain(
      "A permit is the signed file that says a change may ship."
    );
    expect(sub).toContain(
      "A quick deploy ships a change that has already passed its tests in production"
    );
    const go = element.shadowRoot
      .querySelector('[data-id="go-reasons"]')
      .textContent.replace(/\s+/g, " ");
    expect(go).toContain("I chose Go over TypeScript");
  });

  it("marks the first step as the tour anchor and shows it when the tour asks for GlassOps", () => {
    const element = create();
    const anchors = qa(element, "[data-tour-anchor]");
    expect(anchors).toHaveLength(1);
    expect(anchors[0].dataset.key).toBe("plan");
    anchors[0].scrollIntoView = jest.fn();
    anchors[0].focus = jest.fn();
    showMe("glassops");
    expect(anchors[0].scrollIntoView).toHaveBeenCalledTimes(1);
    expect(anchors[0].focus).toHaveBeenCalledWith({ preventScroll: true });
    document.body.removeChild(element);
    showMe("glassops");
    expect(anchors[0].scrollIntoView).toHaveBeenCalledTimes(1);
  });

  it("draws the six steps in order, with the gate as the one marked step", () => {
    const element = create();
    const steps = qa(element, '[data-id="steps"] li');
    expect(steps.map((li) => li.dataset.step)).toEqual([
      "plan",
      "validate",
      "gate",
      "deploy",
      "verify",
      "report"
    ]);
    expect(STEPS).toHaveLength(6);
    const marked = steps.filter((li) => li.classList.contains("step-gate"));
    expect(marked.map((li) => li.dataset.step)).toEqual(["gate"]);
    expect(text(marked[0].querySelector(".step-number"))).toBe(
      "3 · the decision"
    );
    expect(text(marked[0].querySelector(".step-record"))).toBe("signed permit");
    expect(text(q(element, '[data-id="fail-closed"]'))).toContain(
      "Missing evidence is never a pass"
    );
  });

  it("says which Context question each step answers, where it answers one", () => {
    const element = create();
    const questions = qa(element, '[data-id="questions"] li').map(text);
    const answers = qa(element, '[data-id="step-panel"]').map((panel) => {
      const line = panel.querySelector('[data-id="panel-answers"]');
      return line ? text(line) : null;
    });
    expect(answers).toEqual([
      null,
      `What it answers ${questions[1]}`,
      `What it answers ${questions[0]}`,
      `What it answers ${questions[2]}`,
      `What it answers ${questions[3]}`,
      null
    ]);
    // The gate's permit names the commit, so the gate settles the first question.
    expect(STEPS.filter((step) => step.answers)).toHaveLength(4);
    expect(STEPS.find((step) => step.key === "gate").answers).toBe(
      questions[0]
    );
  });

  it("draws the business outcome under the first two calls and under the reasons for Go", () => {
    const element = create();
    expect(qa(element, '[data-id="call-outcome"]').map(text)).toEqual([
      "Why it matters: Each governed deploy waits for my approval, and the record that the change was allowed is a signed permit that names the commit, not a CI log, a chat thread or somebody's memory.",
      "What it prevents: In a governed deploy, a wrong login stops the run before it changes an org, so a deploy to the wrong org is no longer one bad variable away."
    ]);
    const perCall = qa(element, '[data-id="calls"] .call').map(
      (call) => call.querySelectorAll('[data-id="call-outcome"]').length
    );
    expect(perCall).toEqual([1, 1, 0]);
    const go = q(element, '[data-id="go-fold"] [data-id="go-outcome"]');
    expect(text(go)).toBe(
      "What it keeps open: The tool is not tied to one CI system, as my earlier pipeline was, even though this site runs it on GitHub Actions."
    );
  });

  it("draws no links row, because the page header carries the code, docs, Marketplace and governance links", () => {
    const element = create();
    expect(q(element, '[data-id="links"]')).toBeNull();
    expect(q(element, '[data-id="repo-link"]')).toBeNull();
    expect(q(element, '[data-id="governance-link"]')).toBeNull();
    expect(qa(element, "a")).toHaveLength(2);
    expect(REPO_URL).toBe("https://github.com/glassops-platform/glassops");
    expect(DOCS_URL).toBe("https://glassops-platform.github.io/glassops/");
    expect(MARKETPLACE_URL).toBe(
      "https://github.com/marketplace/actions/glassops-cli"
    );
  });

  it("lists the releases in version order and links the releases page for the rest", () => {
    const element = create();
    const bullet = q(element, '[data-id="releases"]');
    const words = text(bullet);
    const order = ["v1.0.0", "v1.0.1", "v1.0.2", "v1.1.0"].map((version) =>
      words.indexOf(version)
    );
    order.forEach((at) => expect(at).toBeGreaterThan(-1));
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(words).not.toMatch(/v1\.2\.0|v1\.3\.0|v1\.4\.0|v1\.5\.0/);
    const link = bullet.querySelector('[data-id="releases-link"]');
    expect(link.getAttribute("href")).toBe(
      "https://github.com/glassops-platform/glassops/releases"
    );
    expect(RELEASES_URL).toBe(link.getAttribute("href"));
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    expect(words).toMatch(
      /Every release is on the releases page, opens in a new tab\.$/
    );
  });

  it("says permits are signed with Sigstore and links the Governance passage on checking one", () => {
    const element = create();
    const fact = q(element, '[data-id="permit-check"]');
    expect(text(fact)).toBe(
      "This site's permits are signed with Sigstore, a public signing service that keeps a public log, and since it moved to v1.5.0 anyone can check one with cosign, the tool that verifies a signature. The Governance page shows how to check a permit yourself."
    );
    // Sigstore signing came before v1.5.0. What v1.5.0 added is the published files that make a
    // check possible, so the version dates only the check.
    expect(text(fact)).not.toMatch(/v1\.5\.0, its permits are signed/);
    const link = fact.querySelector('[data-id="permit-check-link"]');
    expect(link.getAttribute("href")).toBe(
      "/portfolio/governance#check-a-permit"
    );
    expect(PERMIT_CHECK_HASH).toBe("#check-a-permit");
    expect(link.getAttribute("target")).toBeNull();
  });

  it("writes signed permit in lower case, and notes the docs write PERMIT once", () => {
    const element = create();
    const body = text(q(element, "article"));
    expect(body.match(/PERMIT/g)).toHaveLength(1);
    expect(body).toContain("a signed permit (PERMIT in the docs)");
    const decision = text(q(element, '[data-section="decision"]'));
    expect(decision.indexOf("PERMIT")).toBeGreaterThan(-1);
    const context = text(q(element, '[data-section="context"]'));
    expect(context.toLowerCase()).not.toContain("permit");
    // The tests also run before merge and after the deploy, and the guard runs after login, so
    // none of these claims may come back.
    expect(body).not.toMatch(/tests once|tests run once|touches an org/);
    expect(body).toContain("without running the tests again");
  });

  it("asks the four questions as a list and gives each call its own card", () => {
    const element = create();
    expect(qa(element, '[data-id="questions"] li').map(text)).toEqual([
      "Was this the change that was reviewed?",
      "Was it tested against the org it went to?",
      "Who approved it?",
      "Did the org end up holding what we meant to ship?"
    ]);
    expect(qa(element, '[data-id="calls"] h3').map(text)).toEqual([
      "The decision is a file",
      "Fail closed",
      "The safe path is the fast one"
    ]);
  });

  it("gives the reasons for Go in one place", () => {
    const element = create();
    const paragraphs = qa(element, "p").filter((p) => /\bGo\b/.test(text(p)));
    const reasons = paragraphs.filter((p) => p.dataset.id === "go-reasons");
    expect(reasons).toHaveLength(1);
    const reasonText = text(reasons[0]);
    expect(reasonText).toContain("cloud tooling");
    expect(reasonText).toContain("type safe");
    expect(reasonText).toContain("standard library");
    expect(reasonText).toContain("one binary");
  });

  it("states the figures the outcome rests on, with the shadow caveat", () => {
    const element = create();
    const outcome = text(q(element, '[data-section="outcome"]'));
    expect(outcome).toContain("46 of 46");
    expect(outcome).toContain("20 of 20");
    expect(outcome).toContain("122 relevant tests with 0 failures");
    expect(outcome).toContain("23 compared pull request runs");
    expect(outcome).toContain("agreement on a failing change was not shown");
    expect(outcome).toContain(
      "The checks that feed every deploy permit run from the org Id guard to a passed validation"
    );
    expect(outcome).toContain("The tool is written in Go");
    expect(outcome).not.toContain("Seven built in rules");
    expect(outcome).toContain("24 days");
    expect(outcome).toContain(
      "This site pins one release by its digest, which also runs the site's Apex tests"
    );
    expect(outcome).not.toContain("pinned to v1.5.0");
    expect(outcome).not.toContain("v1.4.0");
    expect(outcome).toContain("a failed validation is a signed deny");
  });

  it("draws only the fixed tiles before the read answers", () => {
    const element = create();
    expect(tiles(element).map((t) => t.key)).toEqual(["shadow", "days"]);
    expect(tiles(element)[0]).toEqual({
      key: "shadow",
      value: "0",
      label:
        "disagreements in 23 shadow runs, where GlassOps checked the same pull requests beside the old pipeline without deploying"
    });
    expect(q(element, '[data-id="stats-note"]')).toBeNull();
  });

  it("draws the live tiles first, and the validation line, once the read answers", async () => {
    const element = create();
    getGovernanceEvidence.emit(EVIDENCE);
    await flush();
    expect(tiles(element)).toEqual([
      {
        key: "governed",
        value: "26",
        label:
          "governed deploys through GlassOps since November 18, 2026, each with my approval"
      },
      {
        key: "drills",
        value: "3",
        label:
          "drills denied on purpose, test changes made to fail, each a signed deny"
      },
      {
        key: "shadow",
        value: "0",
        label:
          "disagreements in 23 shadow runs, where GlassOps checked the same pull requests beside the old pipeline without deploying"
      },
      {
        key: "days",
        value: "24",
        label: "days from the design decision to production"
      }
    ]);
    expect(text(q(element, '[data-id="stats-note"]'))).toBe(
      "The one validation I ran before the last governed deploy, on December 4, 2026, counted 1,737 tests with 0 failed, at 99.1% org coverage."
    );
  });

  it("adds the differ sentence once the home page total is read and differs", async () => {
    const element = create();
    getGovernanceEvidence.emit(EVIDENCE);
    getBuildCounts.emit({ apexPassed: 1805, coverage: 99 });
    await flush();
    expect(text(q(element, '[data-id="stats-note"]'))).toBe(
      "The one validation I ran before the last governed deploy, on December 4, 2026, counted 1,737 tests with 0 failed, at 99.1% org coverage. The home page shows 1,805 Apex tests at 99% coverage, because it reads the test run after the last successful deploy, which reports coverage to the whole percent."
    );
  });

  it("leaves the home sentence out when the home page tests match and carry no coverage", async () => {
    const element = create();
    getGovernanceEvidence.emit(EVIDENCE);
    getBuildCounts.emit({ apexPassed: 1737 });
    await flush();
    expect(text(q(element, '[data-id="stats-note"]'))).not.toContain(
      "home page"
    );
    getBuildCounts.emit({ apexPassed: 1737, coverage: 99 });
    await flush();
    expect(text(q(element, '[data-id="stats-note"]'))).toContain(
      "The home page shows 1,737 Apex tests at 99% coverage, because it reads the test run after the last successful deploy, which reports coverage to the whole percent."
    );
  });

  it("draws no live tile and no zero when the read fails", async () => {
    const element = create();
    getGovernanceEvidence.error();
    await flush();
    expect(tiles(element).map((t) => t.key)).toEqual(["shadow", "days"]);
    expect(q(element, '[data-id="stats-note"]')).toBeNull();
  });

  it("leaves out a total it cannot read, and the drills tile when there are none", () => {
    expect(liveStats({ governedTotal: "26", runs: [deploy()] })).toEqual([]);
    expect(liveStats({ governedTotal: -1 })).toEqual([]);
    expect(liveStats({ governedTotal: 4, runs: [deploy()] })).toEqual([
      {
        key: "governed",
        value: "4",
        label:
          "governed deploys through GlassOps since November 18, 2026, each with my approval"
      }
    ]);
    expect(liveStats(null)).toEqual([]);
    expect(countText(2.5)).toBeNull();
    expect(countText(1737)).toBe("1,737");
    expect(countText(26)).toBe("26");
  });

  it("takes the newest deploy that carries validation figures, and none on the Salesforce site", () => {
    expect(lastTestedDeploy(EVIDENCE.runs).runId).toBe("101");
    const salesforceRead = EVIDENCE.runs.map((run) => {
      const copy = { ...run };
      delete copy.validateTestsRun;
      delete copy.validateTestsFailed;
      delete copy.validateCoverage;
      return copy;
    });
    expect(lastTestedDeploy(salesforceRead)).toBeNull();
    expect(
      liveNoteText({ governedTotal: 26, runs: salesforceRead }, false)
    ).toBeNull();
  });

  it("says on the static site that the figures are as of the last build", () => {
    expect(liveNoteText(EVIDENCE, true, { apexPassed: 1805 })).toBe(
      "The one validation I ran before the last governed deploy, on December 4, 2026, counted 1,737 tests with 0 failed, at 99.1% org coverage. The home page shows 1,805 Apex tests, because it reads the test run after the last successful deploy. Read from my governance record when this site was last built."
    );
    expect(liveNoteText(EVIDENCE, true)).toBe(
      "The one validation I ran before the last governed deploy, on December 4, 2026, counted 1,737 tests with 0 failed, at 99.1% org coverage. Read from my governance record when this site was last built."
    );
    expect(liveNoteText({}, true)).toBeNull();
    expect(
      liveNoteText(
        { governedTotal: 26, runs: [deploy({ validateCoverage: 140 })] },
        false,
        { apexPassed: 1805 }
      )
    ).toBe(
      "The one validation I ran before the last governed deploy, on December 4, 2026, counted 1,737 tests with 0 failed. The home page shows 1,805 Apex tests, because it reads the test run after the last successful deploy."
    );
  });

  it("names no client, employer, org, deploy, vendor product or private note", () => {
    const template = readFileSync(
      join(__dirname, "..", "glassopsStory.html"),
      "utf8"
    ).toLowerCase();
    [
      "telus",
      "00dfj",
      "0afhp",
      "0affj",
      "gearset",
      "copado",
      "flosum",
      "autorabit",
      "opsera",
      "sfdx-hardis",
      "cumulusci",
      "sfpowerscripts",
      "private",
      "opa",
      "rego"
    ].forEach((name) => {
      expect(template).not.toMatch(new RegExp(`\\b${name}\\b`));
    });
    expect(template.replace(/&#32;/g, " ")).not.toMatch(/[–—;]/);
    expect(template).not.toMatch(/ - /);
    const script = readFileSync(
      join(__dirname, "..", "glassopsStory.js"),
      "utf8"
    );
    STEPS.forEach((step) => {
      expect(`${step.name} ${step.text} ${step.record}`).not.toMatch(
        /[–—;]| - /
      );
    });
    expect(script).not.toMatch(/0Af[A-Za-z0-9]{12}/);
  });

  it("uses tokens only in the CSS", () => {
    const css = readFileSync(
      join(__dirname, "..", "glassopsStory.css"),
      "utf8"
    ).replace(/\/\*[\s\S]*?\*\//g, "");
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(css).not.toMatch(/\brgba?\(/);
  });

  describe("the chain steps as buttons", () => {
    const RUN = deploy({
      runId: "47749190293",
      runUrl:
        "https://github.com/rdbumstead/salesforce-platform-architect-portfolio/actions/runs/47749190293",
      commitSha: "1bd57187aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      permitId: "permit-9",
      approver: "rdbumstead",
      checks: [
        { rule: "a", outcome: "pass" },
        { rule: "b", outcome: "satisfied_by_approval" },
        { rule: "c", outcome: "skipped" }
      ]
    });
    const panels = (element) => qa(element, '[data-id="step-panel"]');
    const buttons = (element) => qa(element, '[data-id="step-button"]');

    it("draws a button with aria-expanded in each of the six steps, and a panel after it", async () => {
      const element = create();
      await flush();
      expect(buttons(element)).toHaveLength(6);
      buttons(element).forEach((button) => {
        expect(button.getAttribute("aria-expanded")).toBe("false");
        expect(button.nextElementSibling.dataset.id).toBe("step-panel");
        expect(button.closest("li").dataset.step).toBe(button.dataset.key);
      });
    });

    it("hides every closed panel until found and keeps its text in the DOM", async () => {
      const element = create();
      await flush();
      panels(element).forEach((panel) => {
        expect(panel.getAttribute("hidden")).toBe("until-found");
        expect(text(panel.querySelector('[data-id="panel-checks"]'))).toMatch(
          /^What it checks \S/
        );
        expect(text(panel.querySelector('[data-id="panel-hands"]'))).toMatch(
          /^What it hands on \S/
        );
      });
    });

    it("opens one panel at a time and closes it with a second press", async () => {
      const element = create();
      await flush();
      const [plan, validate] = buttons(element);
      plan.click();
      await flush();
      expect(plan.getAttribute("aria-expanded")).toBe("true");
      expect(panels(element)[0].hasAttribute("hidden")).toBe(false);
      validate.click();
      await flush();
      expect(plan.getAttribute("aria-expanded")).toBe("false");
      expect(validate.getAttribute("aria-expanded")).toBe("true");
      expect(panels(element)[0].getAttribute("hidden")).toBe("until-found");
      expect(
        panels(element).filter((panel) => !panel.hasAttribute("hidden"))
      ).toHaveLength(1);
      validate.click();
      await flush();
      expect(validate.getAttribute("aria-expanded")).toBe("false");
    });

    it("opens a panel when a search finds text inside it", async () => {
      const element = create();
      await flush();
      panels(element)[3].dispatchEvent(new CustomEvent("beforematch"));
      await flush();
      expect(buttons(element)[3].getAttribute("aria-expanded")).toBe("true");
    });

    it("keeps the gate marked by its label and permit pill only, never as pressed", async () => {
      const element = create();
      await flush();
      const gate = q(element, '[data-step="gate"] [data-id="step-button"]');
      expect(gate.getAttribute("aria-expanded")).toBe("false");
      expect(text(gate.querySelector(".step-number"))).toBe("3 · the decision");
    });

    it("says the latest governed deploy's real values once the read answers", async () => {
      const element = create();
      getGovernanceEvidence.emit({
        governedTotal: 26,
        runs: [
          deploy({ runId: "1", completedAt: "2026-11-01T00:00:00.000Z" }),
          RUN
        ]
      });
      await flush();
      const latest = (key) =>
        text(q(element, `[data-step="${key}"] [data-id="panel-latest"]`));
      expect(latest("plan")).toBe("Latest governed deploy Commit 1bd5718.");
      expect(latest("validate")).toBe(
        "Latest governed deploy 1,737 run, 0 failed, 99.1% coverage."
      );
      expect(latest("gate")).toBe(
        "Latest governed deploy Permit permit-9. 2 of 3 checks passed or were approved."
      );
      expect(latest("deploy")).toBe(
        "Latest governed deploy Run 47749190293, Success, approver rdbumstead."
      );
      const hrefs = qa(element, '[data-id="panel-link"]').map((link) =>
        link.getAttribute("href")
      );
      expect(hrefs).toEqual(
        expect.arrayContaining([
          "https://github.com/rdbumstead/salesforce-platform-architect-portfolio/releases/download/governance-evidence/47749190293-permit.json",
          "https://github.com/rdbumstead/salesforce-platform-architect-portfolio/releases/download/governance-evidence/47749190293-gate.json",
          "https://github.com/rdbumstead/salesforce-platform-architect-portfolio/releases/download/governance-evidence/47749190293-validate.json",
          "https://github.com/rdbumstead/salesforce-platform-architect-portfolio/releases/download/governance-evidence/47749190293-verify.json",
          EVIDENCE_RELEASE_URL
        ])
      );
      qa(element, '[data-id="panel-link"]').forEach((link) => {
        expect(link.getAttribute("target")).toBe("_blank");
        expect(link.getAttribute("rel")).toBe("noopener noreferrer");
      });
    });

    it("says it could not read a deploy when the read fails, and draws no link", async () => {
      const element = create();
      getGovernanceEvidence.error();
      await flush();
      expect(qa(element, '[data-id="panel-link"]')).toHaveLength(0);
      expect(
        text(q(element, '[data-step="plan"] [data-id="panel-latest"]'))
      ).toBe(
        "Latest governed deploy No governed deploy could be read just now."
      );
    });

    it("picks the newest deploy by date and ignores drills", () => {
      expect(latestDeploy(undefined)).toBeNull();
      expect(latestDeploy([drill()])).toBeNull();
      expect(
        latestDeploy([
          deploy({ runId: "old", completedAt: "2026-11-01T00:00:00.000Z" }),
          drill(),
          deploy({ runId: "new", completedAt: "2026-12-01T00:00:00.000Z" })
        ]).runId
      ).toBe("new");
    });

    it("leaves out a figure the read does not carry and links the file that holds it", () => {
      const bare = latestValue("validate", {
        runId: "55",
        workflow: "deploy"
      });
      expect(bare.text).toBe("The figures are in the validation result.");
      expect(bare.links).toHaveLength(1);
      const noRun = latestValue("verify", { workflow: "deploy" });
      expect(noRun.hasLinks).toBe(false);
      expect(latestValue("plan", { runId: "1" }).text).toBe(
        "The commit is not recorded."
      );
      expect(
        latestValue("deploy", { runId: "1", runUrl: "http://evil" }).hasLinks
      ).toBe(false);
    });
  });

  describe("the folds and the section jump", () => {
    let scrolled;

    beforeEach(() => {
      scrolled = jest.fn();
      window.HTMLElement.prototype.scrollIntoView = scrolled;
    });

    it("folds the Go paragraph and the last two Outcome bullets into native details, closed", () => {
      const element = create();
      const go = q(element, '[data-id="go-fold"]');
      expect(go.tagName).toBe("DETAILS");
      expect(go.open).toBe(false);
      expect(text(go.querySelector("summary"))).toBe("Why I wrote it in Go");
      expect(go.querySelector('[data-id="go-reasons"]')).not.toBeNull();
      const more = q(element, '[data-id="outcome-more"]');
      expect(more.open).toBe(false);
      expect(more.querySelectorAll("li")).toHaveLength(2);
      expect(
        more.querySelector('[data-id="permit-check-link"]')
      ).not.toBeNull();
      expect(
        q(element, '[data-id="outcome-facts"]').querySelectorAll("li")
      ).toHaveLength(1);
    });

    it("jumps to each of the four sections and focuses it", () => {
      const element = create();
      ["chain", "context", "decision", "outcome"].forEach((slug) => {
        scrolled.mockClear();
        expect(jumpTo(slug)).toBe(true);
        const target = q(element, `[data-section="${slug}"]`);
        expect(scrolled).toHaveBeenCalledTimes(1);
        expect(element.shadowRoot.activeElement).toBe(target);
      });
    });

    it("stops hearing the contents list once it leaves the page", () => {
      const element = create();
      document.body.removeChild(element);
      jumpTo("chain");
      expect(scrolled).not.toHaveBeenCalled();
    });

    it("clears the sticky header above a marked section", () => {
      const css = readFileSync(
        join(__dirname, "..", "glassopsStory.css"),
        "utf8"
      );
      expect(css).toMatch(/\[data-section\]\s*\{[^}]*scroll-margin-top: 88px/);
    });
  });

  describe("the tool counts", () => {
    const facts = {
      readAt: "2026-12-18T13:32:58Z",
      stale: false,
      products: {
        glassops: {
          counts: {
            tag: "v9.9.9",
            checks: 11,
            canDeny: 8,
            goLines: 12345,
            goTestLines: 67890,
            testFunctions: 4321
          }
        }
      }
    };

    let made = 0;
    function createWith(readFacts) {
      let Story;
      let make;
      jest.isolateModules(() => {
        jest.doMock("c/productFacts", () => ({ readFacts: () => readFacts }));
        for (const name of [
          "@salesforce/apex/ProjectCardController.getBuildCounts",
          "@salesforce/apex/GovernanceController.getGovernanceEvidence"
        ]) {
          jest.doMock(
            name,
            () => {
              const {
                createApexTestWireAdapter
              } = require("@salesforce/sfdx-lwc-jest");
              return { default: createApexTestWireAdapter(jest.fn()) };
            },
            { virtual: true }
          );
        }
        make = require("@lwc/engine-dom").createElement;
        Story = require("c/glassopsStory").default;
      });
      const element = make(`c-glassops-story-counts-${(made += 1)}`, {
        is: Story
      });
      document.body.appendChild(element);
      return element;
    }

    it("draws every count with the day it was read when the build read them", () => {
      const element = createWith(facts);
      const gate = text(q(element, '[data-step="gate"]'));
      expect(gate).toContain(
        "The policy rules. Every deploy permit draws on 11 checks, from the org Id guard to a passed validation, and 8 of them can deny it, as of December 18, 2026."
      );
      const outcome = text(q(element, '[data-id="outcome-facts"]'));
      expect(outcome).toContain(
        "carries a signed permit. Every deploy permit draws on 11 checks"
      );
      expect(text(q(element, '[data-id="tool-size"]'))).toBe(
        "The tool is 12,345 lines of Go with 67,890 lines of tests across 4,321 test functions, as of December 18, 2026."
      );
    });

    it("draws the wording with no number when the build has no counts", () => {
      const noCounts = {
        readAt: facts.readAt,
        products: { glassops: { tag: "v1.0.0" } }
      };
      [null, noCounts].forEach((value) => {
        const element = createWith(value);
        const words = text(element.shadowRoot);
        expect(words).toContain(PERMIT_CHECKS_BASE);
        expect(words).toContain(TOOL_SIZE_BASE);
        expect(text(q(element, '[data-id="tool-size"]'))).not.toMatch(/\d/);
        expect(text(q(element, '[data-step="gate"]'))).toContain(
          "The policy rules. " + PERMIT_CHECKS_BASE
        );
      });
    });

    it("draws the wording with no number when one count is unusable", () => {
      const broken = {
        ...facts,
        products: {
          glassops: {
            counts: { ...facts.products.glassops.counts, goLines: 0 }
          }
        }
      };
      const element = createWith(broken);
      expect(text(q(element, '[data-id="tool-size"]'))).toBe(TOOL_SIZE_BASE);
      expect(text(q(element, '[data-step="gate"]'))).toContain("11 checks");
    });

    it("types none of the counts into the template or the script", () => {
      const html = readFileSync(
        join(__dirname, "..", "glassopsStory.html"),
        "utf8"
      );
      const script = readFileSync(
        join(__dirname, "..", "glassopsStory.js"),
        "utf8"
      );
      [html, script].forEach((source) => {
        ["17,100", "24,800", "740", "Ten checks", "nine of them"].forEach(
          (typed) => {
            expect(source).not.toContain(typed);
          }
        );
      });
      expect(html).toContain("{toolSize}");
      expect(html).toContain("{approvalOutcome}");
    });
  });

  describe("the pinned version", () => {
    const facts = (deployTag) => ({ products: { glassops: { deployTag } } });

    it("reads a final version from the build's facts", () => {
      expect(pinnedVersion(facts("v1.7.1"))).toBe("v1.7.1");
      expect(pinSentence("v1.7.1")).toBe(
        "This site is pinned to v1.7.1, which also runs the site's Apex tests after each deploy and packs each run's evidence."
      );
    });

    it("leaves the version out where there is no read or the pin is a prerelease", () => {
      expect(pinnedVersion(null)).toBeNull();
      expect(pinnedVersion(facts(null))).toBeNull();
      expect(pinnedVersion(facts("v1.7.1-rc.1"))).toBeNull();
      expect(pinnedVersion(facts("<b>v9</b>"))).toBeNull();
      expect(pinSentence(null)).toBe(
        "This site pins one release by its digest, which also runs the site's Apex tests after each deploy and packs each run's evidence."
      );
    });

    it("draws the version the build read on the releases line", () => {
      let Story;
      let make;
      jest.isolateModules(() => {
        jest.doMock("c/productFacts", () => ({
          readFacts: () => facts("v1.7.1")
        }));
        for (const name of [
          "@salesforce/apex/ProjectCardController.getBuildCounts",
          "@salesforce/apex/GovernanceController.getGovernanceEvidence"
        ]) {
          jest.doMock(
            name,
            () => {
              const {
                createApexTestWireAdapter
              } = require("@salesforce/sfdx-lwc-jest");
              return { default: createApexTestWireAdapter(jest.fn()) };
            },
            { virtual: true }
          );
        }
        make = require("@lwc/engine-dom").createElement;
        Story = require("c/glassopsStory").default;
      });
      const element = make("c-glassops-story-pinned", { is: Story });
      document.body.appendChild(element);
      const words = text(q(element, '[data-id="releases"]'));
      expect(words).toContain("This site is pinned to v1.7.1, which also runs");
      expect(words).not.toContain("pins one release by its digest");
    });

    it("types no pinned version into the template", () => {
      const html = readFileSync(
        join(__dirname, "..", "glassopsStory.html"),
        "utf8"
      );
      expect(html).not.toMatch(/pinned to v\d/);
      expect(html).toContain("{pinSentence}");
    });
  });
});

describe("c-glassops-story governed outcome line", () => {
  const BASE =
    "Each governed deploy waits for my approval, and the record that the change was allowed is a signed permit that names the commit, not a CI log, a chat thread or somebody's memory.";
  const outcome = (element) => text(qa(element, '[data-id="call-outcome"]')[0]);

  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
  });

  it("draws the figure it reads from the wire, and not a typed one", async () => {
    const element = create();
    getGovernanceEvidence.emit({ governedTotal: 4242, runs: [] });
    await flush();
    expect(outcome(element)).toContain("Each of the 4,242 governed deploys");
    getGovernanceEvidence.emit({ governedTotal: 17, runs: [] });
    await flush();
    expect(outcome(element)).toContain("Each of the 17 governed deploys");
    expect(outcome(element)).not.toContain("4,242");
  });

  it("keeps the label and the approved wording around the figure", async () => {
    const element = create();
    getGovernanceEvidence.emit({ governedTotal: 4242, runs: [] });
    await flush();
    expect(outcome(element)).toBe(
      "Why it matters: Each of the 4,242 governed deploys so far waited for my approval, and the record that the change was allowed is a signed permit that names the commit, not a CI log, a chat thread or somebody's memory."
    );
    const label = qa(element, '[data-id="call-outcome"]')[0].querySelector(
      ".business-outcome-label"
    );
    expect(text(label)).toBe("Why it matters:");
  });

  it("shows the same number as the governed tile", async () => {
    const element = create();
    getGovernanceEvidence.emit({ governedTotal: 4242, runs: [] });
    await flush();
    const tile = text(q(element, '[data-stat="governed"] dd'));
    expect(outcome(element)).toContain(`Each of the ${tile} governed deploys`);
  });

  it.each([
    ["no data", undefined],
    ["an empty read", {}],
    ["zero", { governedTotal: 0 }],
    ["a negative", { governedTotal: -3 }],
    ["a string", { governedTotal: "7" }],
    ["a fraction", { governedTotal: 3.5 }]
  ])("draws the approved line for %s", async (_name, data) => {
    const element = create();
    if (data !== undefined) {
      getGovernanceEvidence.emit(data);
      await flush();
    }
    expect(outcome(element)).toBe(`Why it matters: ${BASE}`);
    expect(outcome(element)).not.toMatch(/[{}]|NaN|undefined/);
  });

  it("draws the approved line when the read fails", async () => {
    const element = create();
    getGovernanceEvidence.error();
    await flush();
    expect(outcome(element)).toBe(`Why it matters: ${BASE}`);
  });

  it("types no digit in the outcome paragraph of the template or the base line", () => {
    const fs = require("fs");
    const path = require("path");
    const html = fs.readFileSync(
      path.join(__dirname, "..", "glassopsStory.html"),
      "utf8"
    );
    const paragraph = html.match(
      /<p class="business-outcome" data-id="call-outcome">([\s\S]*?)<\/p>/
    )[1];
    expect(paragraph.replace(/&#\d+;|\{\w+\}/g, "")).not.toMatch(/\d/);
    expect(BASE).not.toMatch(/\d/);
  });
});
