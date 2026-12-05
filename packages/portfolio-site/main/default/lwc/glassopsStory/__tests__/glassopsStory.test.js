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
import GlassopsStory, {
  REPO_URL,
  DOCS_URL,
  MARKETPLACE_URL,
  RELEASES_URL,
  PERMIT_CHECK_HASH,
  STEPS,
  countText,
  lastTestedDeploy,
  liveStats,
  liveNoteText
} from "c/glassopsStory";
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

  it("draws the chain, then Context, Decision and Outcome, in order", () => {
    const element = create();
    expect(qa(element, "h2.section-heading").map(text)).toEqual([
      "How a change reaches production",
      "Context",
      "Decision",
      "Outcome"
    ]);
    qa(element, "section").forEach((section) => {
      expect(section.getAttribute("aria-labelledby")).toBe(
        section.querySelector("h2").id
      );
    });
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

  it("links the repository, docs and Marketplace listing in new tabs, and the Governance page in place", () => {
    const element = create();
    const links = qa(element, '[data-id="links"] a');
    expect(links.map((a) => a.getAttribute("href"))).toEqual([
      "https://github.com/glassops-platform/glassops",
      "https://glassops-platform.github.io/glassops/",
      "https://github.com/marketplace/actions/glassops-cli",
      "/portfolio/governance"
    ]);
    expect(links.map(text)).toEqual([
      "View the code, opens in a new tab",
      "Read the docs, opens in a new tab",
      "Get it on GitHub Marketplace, opens in a new tab",
      "See every governed deploy"
    ]);
    expect(REPO_URL).toBe(links[0].getAttribute("href"));
    expect(DOCS_URL).toBe(links[1].getAttribute("href"));
    expect(MARKETPLACE_URL).toBe(links[2].getAttribute("href"));
    expect(links[2].dataset.id).toBe("marketplace-link");
    links.slice(0, 3).forEach((a) => {
      expect(a.getAttribute("target")).toBe("_blank");
      expect(a.getAttribute("rel")).toBe("noopener noreferrer");
    });
    expect(links[3].getAttribute("target")).toBeNull();
    expect(qa(element, "a")).toHaveLength(6);
  });

  it("lists the releases in version order and links the releases page for the rest", () => {
    const element = create();
    const bullet = q(element, '[data-id="releases"]');
    const words = text(bullet);
    const order = ["v1.0.0", "v1.0.1", "v1.0.2", "v1.1.0", "v1.5.0"].map(
      (version) => words.indexOf(version)
    );
    order.forEach((at) => expect(at).toBeGreaterThan(-1));
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(words).not.toMatch(/v1\.2\.0|v1\.3\.0|v1\.4\.0/);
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
      "This site's permits are signed with Sigstore, and since it moved to v1.5.0 anyone can check one with cosign. The Governance page shows how to check a permit yourself."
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
    expect(outcome).toContain("Ten checks feed every deploy permit");
    expect(outcome).toContain("nine of them can deny it");
    expect(outcome).not.toContain("Seven built in rules");
    expect(outcome).toContain("24 days");
    expect(outcome).toContain("740 test functions");
    expect(outcome).toContain("pinned to v1.5.0");
    expect(outcome).not.toContain("v1.4.0");
    expect(outcome).toContain("a failed validation is a signed deny");
  });

  it("draws only the fixed tiles before the read answers", () => {
    const element = create();
    expect(tiles(element).map((t) => t.key)).toEqual(["shadow", "days"]);
    expect(tiles(element)[0]).toEqual({
      key: "shadow",
      value: "0",
      label: "disagreements in 23 shadow runs beside the old pipeline"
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
        label: "governed deploys, each with my approval"
      },
      {
        key: "drills",
        value: "3",
        label: "drills denied on purpose, each a signed deny"
      },
      {
        key: "shadow",
        value: "0",
        label: "disagreements in 23 shadow runs beside the old pipeline"
      },
      {
        key: "days",
        value: "24",
        label: "days from the design decision to production"
      }
    ]);
    expect(text(q(element, '[data-id="stats-note"]'))).toBe(
      "The validation behind the last governed deploy ran 1737 tests with 0 failed, at 99.1% org coverage."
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
        label: "governed deploys, each with my approval"
      }
    ]);
    expect(liveStats(null)).toEqual([]);
    expect(countText(2.5)).toBeNull();
    expect(countText(1737)).toBe("1737");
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
    expect(liveNoteText(EVIDENCE, true)).toBe(
      "The validation behind the last governed deploy ran 1737 tests with 0 failed, at 99.1% org coverage. Read from my governance record when this site was last built."
    );
    expect(liveNoteText({}, true)).toBeNull();
    expect(
      liveNoteText(
        { governedTotal: 26, runs: [deploy({ validateCoverage: 140 })] },
        false
      )
    ).toBe(
      "The validation behind the last governed deploy ran 1737 tests with 0 failed."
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
});
