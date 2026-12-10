/**
 * @description       : Unit tests for governanceStory: the Decision section with its label, the
 *                      six controls in order, an auditor line and a proof link on each, the
 *                      auditor fold from 720 px, the title buttons and until found panels on a
 *                      phone, the passage on checking a permit and when it opens, the link
 *                      targets, and the text rules (no client, no dash or semicolon).
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @Created           : 11/21/2026
 **/
import { jumpTo } from "c/sectionJump";
import { readFileSync } from "fs";
import { join } from "path";
import { createElement } from "@lwc/engine-dom";
import GovernanceStory, { CONTROLS, PHONE_QUERY } from "c/governanceStory";
import {
  PERMIT_CHECK_HASH,
  PERMIT_CHECK_COMMAND,
  PERMIT_PAYLOAD_FILE,
  PERMIT_BUNDLE_FILE,
  EVIDENCE_RELEASE_URL,
  PERMIT_GUIDE_URL,
  RECORD_DRAWN_EVENT
} from "c/governanceEvidence";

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

const REPO =
  "https://github.com/rdbumstead/salesforce-platform-architect-portfolio";

function create() {
  const element = createElement("c-governance-story", { is: GovernanceStory });
  document.body.appendChild(element);
  return element;
}

const q = (element, selector) => element.shadowRoot.querySelector(selector);
const qa = (element, selector) =>
  Array.from(element.shadowRoot.querySelectorAll(selector));
const text = (node) => node.textContent.replace(/\s+/g, " ").trim();

describe("c-governance-story", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
  });

  it("draws the sections open and keeps each control a boxed card", () => {
    const element = create();
    const section = q(element, '[data-section="controls"]');
    expect(section.classList.contains("pf-panel_open")).toBe(true);
    expect(q(element, '[data-id="permit-check"]').classList).toContain(
      "pf-panel_open"
    );
    const controls = qa(element, '[data-id="control"]');
    expect(controls.length).toBeGreaterThan(1);
    controls.forEach((control) => {
      expect(control.classList.contains("pf-panel")).toBe(true);
      expect(control.classList.contains("pf-panel_open")).toBe(false);
    });
  });

  it("draws the Decision section with its label and says why a change needs proof", () => {
    const element = create();
    expect(qa(element, '[data-id="part-label"]').map(text)).toEqual([
      "Decision"
    ]);
    const sections = qa(element, "section");
    expect(sections).toHaveLength(1);
    expect(sections[0].getAttribute("aria-labelledby")).toBe(
      sections[0].querySelector("h2").id
    );
    expect(text(q(element, '[data-id="intro"]'))).toContain(
      "Merges to main that change metadata deploy to a real Salesforce org."
    );
    expect(text(q(element, '[data-id="auditor-line"]'))).toBe(
      "For each control I say what an IT auditor would test in change management, and then I show the record."
    );
  });

  it("links the GlassOps page under the base path", () => {
    const element = create();
    expect(
      q(element, '[data-id="glassops-page-link"]').getAttribute("href")
    ).toBe("/portfolio/glassops");
  });

  it("draws the six controls in order, each under an h3", () => {
    const element = create();
    const controls = qa(element, '[data-id="control"]');
    expect(controls.map((node) => node.dataset.control)).toEqual([
      "approval",
      "gate",
      "parity",
      "leak-scan",
      "tokens",
      "kill-switches"
    ]);
    controls.forEach((node, index) => {
      expect(text(node.querySelector("h3"))).toBe(CONTROLS[index].title);
    });
  });

  it("gives every control an auditor line and at least one proof link", () => {
    const element = create();
    qa(element, '[data-id="control"]').forEach((node) => {
      expect(text(node.querySelector('[data-id="audit"]'))).toMatch(
        /^An auditor would test: \S/
      );
      expect(
        text(node.querySelector('[data-id="does"]')).length
      ).toBeGreaterThan(40);
      expect(
        node.querySelectorAll('[data-id="proof-link"]').length
      ).toBeGreaterThan(0);
    });
  });

  it("opens a file on GitHub in a new tab", () => {
    const element = create();
    const links = qa(element, '[data-id="proof-link"]');
    const files = links.filter((link) =>
      link.getAttribute("href").startsWith(REPO)
    );
    expect(files.length).toBeGreaterThan(5);
    expect(files.map((link) => link.getAttribute("href"))).toEqual(
      expect.arrayContaining([
        `${REPO}/blob/main/.github/workflows/deploy.yml`,
        `${REPO}/blob/main/web/build/leak-scan.mjs`
      ])
    );
    expect(
      files.every(
        (link) =>
          link.getAttribute("href").includes("/blob/main/") &&
          link.getAttribute("target") === "_blank" &&
          link.getAttribute("rel") === "noopener noreferrer" &&
          text(link).includes("opens in a new tab")
      )
    ).toBe(true);
  });

  it("opens a decision record in the docs viewer, in the same tab", () => {
    const element = create();
    const records = qa(element, '[data-id="proof-link"]').filter(
      (link) => !link.getAttribute("href").startsWith(REPO)
    );
    expect(records.map((link) => link.getAttribute("href"))).toEqual([
      "/portfolio/docs?doc=adr-044",
      "/portfolio/docs?doc=adr-041",
      "/portfolio/docs?doc=adr-028"
    ]);
    expect(
      records.every(
        (link) =>
          link.getAttribute("target") === null &&
          !text(link).includes("opens in a new tab")
      )
    ).toBe(true);
  });

  it("points every proof at a file that exists in the repository", () => {
    const root = join(__dirname, "..", "..", "..", "..", "..", "..", "..");
    CONTROLS.flatMap((control) => control.proofs)
      .filter((proof) => proof.href.startsWith(REPO))
      .forEach((proof) => {
        const file = proof.href.slice(`${REPO}/blob/main/`.length);
        expect(() => readFileSync(join(root, file))).not.toThrow();
      });
  });

  it("is honest that one person approves", () => {
    const element = create();
    expect(text(q(element, '[data-control="approval"]'))).toContain(
      "I am the only person on this project"
    );
  });

  it("says the approver login is stored, older rows were filled in from an approval record with no date, and the row date is when the run completed", () => {
    const element = create();
    const body = text(q(element, '[data-control="approval"]'));
    expect(body).toContain(
      "The approver's GitHub login is stored with each governed deploy."
    );
    expect(body).toContain(
      "For deploys before November 21, 2026 I filled the approver in later from the run's approval record, which each row links. That record names the approver and has no date. The date on a row is when the run completed."
    );
    expect(body).not.toContain("Since November 21, 2026");
  });

  it("says a permit is signed with Sigstore and earlier permits with the environment's key", () => {
    const element = create();
    const body = text(q(element, '[data-control="gate"]'));
    expect(body).toContain(
      "Since December 2026 a permit is signed with Sigstore under the identity of my deploy workflow on main, and the signature is written to Sigstore's public transparency log."
    );
    expect(body).toContain(
      "Earlier permits were signed with a key only the production deploy environment holds."
    );
    expect(body).not.toContain("a visitor cannot");
  });

  it("says the job that signs the permit runs only in the approval environment, not that a key lives there", () => {
    const element = create();
    const body = text(q(element, '[data-control="approval"]'));
    expect(body).toContain(
      "The job that signs the permit runs only in that environment, so GlassOps deploys nothing until I approve the run."
    );
    expect(body).not.toContain(
      "The key that signs the permit lives only there"
    );
  });

  it("asks the reader to open a permit, a validation result, a verify result and a drill's deny", () => {
    const element = create();
    const audit = text(q(element, '[data-control="gate"] [data-id="audit"]'));
    expect(audit).toContain(
      "Open a deploy's permit, validation result and verify result from its row"
    );
    expect(audit).toContain(
      "The tests and coverage on the row are read from that validation result"
    );
    expect(audit).toContain("open a drill's deny");
  });

  it("names no client, employer, org or certification and uses no dash or semicolon", () => {
    const body = JSON.stringify(CONTROLS).toLowerCase();
    const template = readFileSync(
      join(__dirname, "..", "governanceStory.html"),
      "utf8"
    ).toLowerCase();
    ["telus", "00dfj", "0afhp", "soc 2", "iso 27001", "sox"].forEach((name) => {
      expect(body).not.toContain(name);
      expect(template).not.toContain(name);
    });
    const prose = [
      ...CONTROLS.flatMap((control) => [
        control.title,
        control.does,
        control.audit,
        ...control.proofs.map((proof) => proof.label)
      ]),
      template.replace(/&#32;/g, " ").replace(/<[^>]*>/g, " ")
    ].join(" ");
    expect(prose).not.toMatch(/[–—;]/);
    expect(prose).not.toMatch(/ - /);
  });

  it("uses tokens only in the CSS", () => {
    const css = readFileSync(
      join(__dirname, "..", "governanceStory.css"),
      "utf8"
    ).replace(/\/\*[\s\S]*?\*\//g, "");
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(css).not.toMatch(/\brgba?\(/);
  });

  describe("the six controls on a wide screen", () => {
    it("folds the auditor text and the proofs under a details of each control, and keeps the does line outside it", () => {
      const element = create();
      qa(element, '[data-id="control"]').forEach((node) => {
        const fold = node.querySelector('[data-id="audit-fold"]');
        expect(fold.tagName).toBe("DETAILS");
        expect(fold.open).toBe(false);
        expect(text(fold.querySelector("summary"))).toBe(
          "What an auditor would test"
        );
        expect(fold.querySelector('[data-id="audit"]')).not.toBeNull();
        expect(
          fold.querySelectorAll('[data-id="proof-link"]').length
        ).toBeGreaterThan(0);
        expect(
          node.querySelector('[data-id="does"]').closest("details")
        ).toBeNull();
        expect(node.querySelector('[data-id="control-toggle"]')).toBeNull();
      });
    });

    it("keeps all 14 proof links", () => {
      const element = create();
      expect(qa(element, '[data-id="proof-link"]')).toHaveLength(14);
    });
  });

  describe("the six controls on a phone", () => {
    let originalMatchMedia;
    let listeners;

    function phone(matches) {
      listeners = [];
      window.matchMedia = jest.fn((query) => ({
        matches: query === PHONE_QUERY ? matches : false,
        addEventListener: (type, fn) => listeners.push(fn),
        removeEventListener: (type, fn) => {
          listeners = listeners.filter((item) => item !== fn);
        }
      }));
    }

    beforeEach(() => {
      originalMatchMedia = window.matchMedia;
    });

    afterEach(() => {
      window.matchMedia = originalMatchMedia;
    });

    it("puts a button with aria-expanded inside each h3, and hides each closed card until found", async () => {
      phone(true);
      const element = create();
      await Promise.resolve();
      const controls = qa(element, '[data-id="control"]');
      expect(controls).toHaveLength(6);
      controls.forEach((node, index) => {
        const heading = node.querySelector("h3");
        const button = heading.querySelector("button");
        expect(text(button)).toBe(CONTROLS[index].title);
        expect(button.getAttribute("aria-expanded")).toBe("false");
        const panel = node.querySelector('[data-id="control-panel"]');
        expect(panel.getAttribute("hidden")).toBe("until-found");
        expect(node.querySelector('[data-id="audit-fold"]')).toBeNull();
      });
    });

    it("keeps every card's text and all 14 proof links in the DOM while closed", async () => {
      phone(true);
      const element = create();
      await Promise.resolve();
      expect(qa(element, '[data-id="proof-link"]')).toHaveLength(14);
      expect(qa(element, '[data-id="does"]')).toHaveLength(6);
      expect(qa(element, '[data-id="audit"]')).toHaveLength(6);
    });

    it("opens a card with its title button and closes it with a second press", async () => {
      phone(true);
      const element = create();
      await Promise.resolve();
      const node = qa(element, '[data-id="control"]')[1];
      const button = node.querySelector("button");
      button.click();
      await Promise.resolve();
      expect(button.getAttribute("aria-expanded")).toBe("true");
      expect(
        node.querySelector('[data-id="control-panel"]').hasAttribute("hidden")
      ).toBe(false);
      button.click();
      await Promise.resolve();
      expect(button.getAttribute("aria-expanded")).toBe("false");
      expect(
        node.querySelector('[data-id="control-panel"]').getAttribute("hidden")
      ).toBe("until-found");
    });

    it("opens a card when a search finds text inside it", async () => {
      phone(true);
      const element = create();
      await Promise.resolve();
      const node = qa(element, '[data-id="control"]')[2];
      node
        .querySelector('[data-id="control-panel"]')
        .dispatchEvent(new CustomEvent("beforematch"));
      await Promise.resolve();
      expect(node.querySelector("button").getAttribute("aria-expanded")).toBe(
        "true"
      );
    });

    it("switches to the folds when the screen grows past 720 px", async () => {
      phone(true);
      const element = create();
      await Promise.resolve();
      listeners.forEach((fn) => fn({ matches: false }));
      await Promise.resolve();
      expect(qa(element, '[data-id="audit-fold"]')).toHaveLength(6);
      expect(qa(element, '[data-id="control-toggle"]')).toHaveLength(0);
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
      const element = create();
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

    it("is a native details with its heading in the summary, closed until the address names it", () => {
      const element = create();
      const fold = passage(element);
      expect(fold.tagName).toBe("DETAILS");
      expect(fold.open).toBe(false);
      expect(fold.firstElementChild.tagName).toBe("SUMMARY");
      expect(
        fold.firstElementChild.querySelector('[data-id="check-heading"]')
      ).not.toBeNull();
    });

    it("comes after the six controls", () => {
      const element = create();
      const controls = q(element, '[data-id="controls"]');
      expect(
        controls.compareDocumentPosition(passage(element)) &
          Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy();
    });

    it("opens, scrolls to its heading and focuses it when the address names it, and again once the record above it is drawn", async () => {
      window.location.hash = PERMIT_CHECK_HASH;
      const element = create();
      await Promise.resolve();
      const heading = q(element, '[data-id="check-heading"]');
      expect(passage(element).open).toBe(true);
      expect(window.HTMLElement.prototype.scrollIntoView).toHaveBeenCalledTimes(
        1
      );
      expect(element.shadowRoot.activeElement).toBe(heading);
      expect(heading.getAttribute("tabindex")).toBe("-1");
      document.dispatchEvent(new CustomEvent(RECORD_DRAWN_EVENT));
      expect(window.HTMLElement.prototype.scrollIntoView).toHaveBeenCalledTimes(
        2
      );
    });

    it("stays closed and does not scroll for any other address", async () => {
      window.location.hash = "#elsewhere";
      const element = create();
      await Promise.resolve();
      document.dispatchEvent(new CustomEvent(RECORD_DRAWN_EVENT));
      expect(passage(element).open).toBe(false);
      expect(
        window.HTMLElement.prototype.scrollIntoView
      ).not.toHaveBeenCalled();
    });

    it("opens and scrolls on a later change to the hash", async () => {
      window.location.hash = "#elsewhere";
      const element = create();
      expect(
        window.HTMLElement.prototype.scrollIntoView
      ).not.toHaveBeenCalled();
      window.location.hash = PERMIT_CHECK_HASH;
      window.dispatchEvent(new CustomEvent("hashchange"));
      expect(window.HTMLElement.prototype.scrollIntoView).toHaveBeenCalledTimes(
        1
      );
      expect(passage(element).open).toBe(true);
      expect(element.shadowRoot.activeElement).toBe(
        q(element, '[data-id="check-heading"]')
      );
    });

    it("stops listening for the hash once it leaves the page", async () => {
      const element = create();
      document.body.removeChild(element);
      window.location.hash = PERMIT_CHECK_HASH;
      window.dispatchEvent(new CustomEvent("hashchange"));
      expect(
        window.HTMLElement.prototype.scrollIntoView
      ).not.toHaveBeenCalled();
    });
  });
});

describe("c-governance-story contents pills", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
  });

  const mountForJump = () => Promise.resolve(create());

  it("scrolls to and focuses the controls section when a pill asks for it", async () => {
    const element = await mountForJump();
    const target = element.shadowRoot.querySelector(
      '[data-section="controls"]'
    );
    expect(target).not.toBeNull();
    target.scrollIntoView = jest.fn();
    const focus = jest.spyOn(target, "focus");
    expect(jumpTo("controls")).toBe(true);
    expect(target.scrollIntoView).toHaveBeenCalledWith(
      expect.objectContaining({ block: "start" })
    );
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
    expect(target.getAttribute("tabindex")).toBe("-1");
  });

  it("scrolls to and focuses the permit section when a pill asks for it", async () => {
    const element = await mountForJump();
    const target = element.shadowRoot.querySelector('[data-section="permit"]');
    expect(target).not.toBeNull();
    target.scrollIntoView = jest.fn();
    const focus = jest.spyOn(target, "focus");
    expect(jumpTo("permit")).toBe(true);
    expect(target.scrollIntoView).toHaveBeenCalledWith(
      expect.objectContaining({ block: "start" })
    );
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
    expect(target.getAttribute("tabindex")).toBe("-1");
    expect(
      element.shadowRoot.querySelector('[data-id="permit-check"]').open
    ).toBe(true);
  });

  it("stops listening for a jump once it is removed", async () => {
    const element = await mountForJump();
    const target = element.shadowRoot.querySelector(
      '[data-section="controls"]'
    );
    target.scrollIntoView = jest.fn();
    document.body.removeChild(element);
    jumpTo("controls");
    expect(target.scrollIntoView).not.toHaveBeenCalled();
  });
});
