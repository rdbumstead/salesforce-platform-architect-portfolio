/**
 * @description       : The static half of the Governance page (Pillar F): the six controls in
 *                      front of production and the passage on checking a permit yourself. Each
 *                      control says what it does, what an IT auditor would test and which file,
 *                      test or decision record proves it, and every proof is a link. The opening
 *                      lines say why production change needs proof, and the page lead says it
 *                      claims no certification. From 720 px the auditor text and the proofs sit
 *                      in a native details under each control. On a phone each control title is a
 *                      button inside its heading that opens the whole card, and a closed card is
 *                      hidden until found, so in page search can still open it. The passage on
 *                      checking a permit is a details that opens when the address ends in
 *                      #check-a-permit. The controls section and the permit heading are marked data-section
 *                      (controls, permit) and answer the contents pills through c/sectionJump. A
 *                      jump to the permit opens its details first. The evidence list is the component c:governanceEvidence,
 *                      placed above this one, and Alternatives considered and Related decisions
 *                      come from c:storyDecisions under the governance story key. The copy lives
 *                      here and is a draft until I approve it.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @trailhead         : https://www.salesforce.com/trailblazer/rbumstead
 * @Created           : 11/21/2026
 **/
import { LightningElement } from "lwc";
import basePath from "@salesforce/community/basePath";
import { REPO_URL } from "c/footer";
import { onSectionJump, revealSection } from "c/sectionJump";
import {
  EVIDENCE_RELEASE_URL,
  PERMIT_BUNDLE_FILE,
  PERMIT_CHECK_COMMAND,
  PERMIT_CHECK_HASH,
  PERMIT_GUIDE_URL,
  PERMIT_PAYLOAD_FILE,
  RECORD_DRAWN_EVENT
} from "c/governanceEvidence";

/** Under 720 px a control title is a button and the card opens as a whole. */
export const PHONE_QUERY = "(max-width: 719.98px)";

/**
 * The file on the main branch of this repository, as a link target.
 * @param {string} file the path in the repository
 * @returns {string} the address
 */
function blob(file) {
  return `${REPO_URL}/blob/main/${file}`;
}

/**
 * A decision record in the docs viewer.
 * @param {string} number the three digit record number
 * @returns {string} the address
 */
function adr(number) {
  return `${basePath || ""}/docs?doc=adr-${number}`;
}

/**
 * The controls, in the order a change reaches production. Each proof is a link to a file in
 * this repository on GitHub, or to a decision record in the docs viewer.
 */
export const CONTROLS = Object.freeze([
  {
    key: "approval",
    title: "Approval before each governed deploy",
    does: "A governed deploy waits in a protected GitHub environment named glassops-deploy. The job that signs the permit runs only in that environment, so GlassOps deploys nothing until I approve the run. The diagram files deploy inside that approved job. The two manual modes skip GlassOps but wait in the same environment for my approval. The approver's GitHub login is stored with each governed deploy. For deploys before November 21, 2026 I filled the approver in later from the run's approval record, which each row links. That record names the approver and has no date. The date on a row is when the run completed.",
    audit:
      "Pick a deploy from the list. Check that its run shows an approval, that the approver is named in the record, and that the GlassOps job cannot start without one. I am the only person on this project, so this shows a deliberate approval step with a record of it, not a second person.",
    proofs: [
      {
        label: "The deploy workflow",
        href: blob(".github/workflows/deploy.yml")
      },
      {
        label: "The production policy",
        href: blob(".github/glassops/prod.yaml")
      }
    ]
  },
  {
    key: "gate",
    title: "A signed decision from the gate",
    does: "Before a deploy, GlassOps checks the change against the policy and signs a permit or a deny. Since December 2026 a permit is signed with Sigstore under the identity of my deploy workflow on main, and the signature is written to Sigstore's public transparency log. Earlier permits were signed with a key only the production deploy environment holds. The deploy step refuses to run without a permit for that exact commit. The checks include a passing validation and the environment approval, and test coverage of at least 75 percent when the change includes Apex.",
    audit:
      "Open a deploy's permit, validation result and verify result from its row. Check that the permit names the same commit and that the validation result passed. The tests and coverage on the row are read from that validation result, so check them against it. Then open a drill's deny, where the rule that failed is named.",
    proofs: [
      {
        label: "The production policy",
        href: blob(".github/glassops/prod.yaml")
      },
      {
        label: "Decision record 44, GlassOps makes the production deploy",
        href: adr("044"),
        internal: true
      }
    ]
  },
  {
    key: "parity",
    title: "The public pages show what a visitor could be shown",
    does: "The static pages are built from data a build user reads. Tests run every allowed read as the guest and as the build user and compare the results, so the build cannot publish more than the guest is allowed to see.",
    audit:
      "Ask for the tests that prove access control and look at what they compare. Check that a read the guest cannot make is not on the allowed list.",
    proofs: [
      {
        label: "The export parity test",
        href: blob(
          "packages/portfolio-site/main/default/classes/SiteExportResourceTest.cls"
        )
      },
      {
        label: "The testimonial parity test",
        href: blob(
          "packages/portfolio-site/main/default/classes/SiteExportTestimonialParityTest.cls"
        )
      },
      {
        label: "Decision record 41, the static front end",
        href: adr("041"),
        internal: true
      }
    ]
  },
  {
    key: "leak-scan",
    title: "A scan of the built site for secrets and personal data",
    does: "After each build the leak scan reads every file in the output. It fails the build on a Salesforce session id, a bearer token, an OAuth token field, a private key or an email address that is not on the allowed list.",
    audit:
      "Ask for the scan's rules and for a build log that shows it ran. Check that a failure stops the build and does not only warn.",
    proofs: [
      { label: "The leak scan", href: blob("web/build/leak-scan.mjs") },
      { label: "The site workflow", href: blob(".github/workflows/site.yml") }
    ]
  },
  {
    key: "tokens",
    title: "Audit rows and rate limits on API access",
    does: "A visitor who wants the API asks for a short lived token. Every attempt, allowed or refused, writes one audit row with its outcome. A request is limited to 15 a minute for each email and address, and no more than 50 tokens are issued in a day. The audit rows are private and the guest cannot read them.",
    audit:
      "Ask for the log of access requests, the limits and how access is stopped. Check that a refused attempt leaves a row as well, and that the daily cap can be set to zero to pause issuing.",
    proofs: [
      {
        label: "The token service",
        href: blob(
          "packages/integration-api/main/default/classes/TokenExchangeService.cls"
        )
      },
      {
        label: "Decision record 28, evaluator access",
        href: adr("028"),
        internal: true
      }
    ]
  },
  {
    key: "kill-switches",
    title: "Kill switches for the features that call Salesforce",
    does: "Five features call Salesforce while a visitor waits: the contact form, testimonials, the cover letter, the API Lab and the live readings. Each has a switch set to live or recorded in one file. Setting it to recorded turns the feature off at the next site deploy. A host that is not the production site is always recorded.",
    audit:
      "Ask how a feature is stopped during an incident and who can do it. Check the switch values in the file and the test that fails when one goes missing.",
    proofs: [
      { label: "The switch values", href: blob("web/wrangler.toml") },
      {
        label: "The switch logic",
        href: blob("web/functions/_lib/features.js")
      },
      { label: "The switch test", href: blob("web/test/functions.test.mjs") }
    ]
  }
]);

export default class GovernanceStory extends LightningElement {
  isPhone = false;
  openKeys = {};
  phoneQuery;
  phoneListener;
  boundHashChange = () => this.revealPermitCheck();
  boundRecordDrawn = () => this.revealPermitCheck();

  connectedCallback() {
    if (
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function"
    ) {
      this.phoneQuery = window.matchMedia(PHONE_QUERY);
      this.isPhone = Boolean(this.phoneQuery && this.phoneQuery.matches);
      this.phoneListener = (event) => {
        this.isPhone = Boolean(event.matches);
      };
      if (typeof this.phoneQuery.addEventListener === "function") {
        this.phoneQuery.addEventListener("change", this.phoneListener);
      } else if (typeof this.phoneQuery.addListener === "function") {
        this.phoneQuery.addListener(this.phoneListener);
      }
    }
    window.addEventListener("hashchange", this.boundHashChange);
    document.addEventListener(RECORD_DRAWN_EVENT, this.boundRecordDrawn);
    this.pendingReveal = true;
    this._offSectionJump = onSectionJump((section) =>
      revealSection(this.template, section)
    );
  }

  disconnectedCallback() {
    if (this.phoneQuery && this.phoneListener) {
      if (typeof this.phoneQuery.removeEventListener === "function") {
        this.phoneQuery.removeEventListener("change", this.phoneListener);
      } else if (typeof this.phoneQuery.removeListener === "function") {
        this.phoneQuery.removeListener(this.phoneListener);
      }
    }
    window.removeEventListener("hashchange", this.boundHashChange);
    document.removeEventListener(RECORD_DRAWN_EVENT, this.boundRecordDrawn);
    if (this._offSectionJump) {
      this._offSectionJump();
      this._offSectionJump = undefined;
    }
  }

  renderedCallback() {
    // A closed phone card is hidden until found. The attribute is set here because a template
    // binding can only write the boolean form.
    this.template
      .querySelectorAll('[data-id="control-panel"]')
      .forEach((panel) => {
        if (this.openKeys[panel.dataset.key]) {
          panel.removeAttribute("hidden");
        } else {
          panel.setAttribute("hidden", "until-found");
        }
      });
    if (this.pendingReveal) {
      this.pendingReveal = false;
      this.revealPermitCheck();
    }
  }

  handleToggle(event) {
    const key = event.currentTarget.dataset.key;
    this.openKeys = { ...this.openKeys, [key]: !this.openKeys[key] };
  }

  /** A search that finds text inside a closed card opens the card. */
  handleBeforeMatch(event) {
    const key = event.currentTarget.dataset.key;
    this.openKeys = { ...this.openKeys, [key]: true };
  }

  /** Opens the passage on checking a permit, scrolls to it and focuses its heading when the address names it. */
  revealPermitCheck() {
    if (window.location.hash !== PERMIT_CHECK_HASH) {
      return;
    }
    const heading = this.template.querySelector('[data-id="check-heading"]');
    const fold = this.template.querySelector('[data-id="permit-check"]');
    if (!heading || !fold) {
      return;
    }
    fold.open = true;
    if (typeof heading.scrollIntoView === "function") {
      heading.scrollIntoView({ block: "start" });
    }
    heading.focus();
  }

  get glassopsHref() {
    return `${basePath || ""}/glassops`;
  }

  get evidenceReleaseUrl() {
    return EVIDENCE_RELEASE_URL;
  }

  get permitGuideUrl() {
    return PERMIT_GUIDE_URL;
  }

  get permitPayloadFile() {
    return PERMIT_PAYLOAD_FILE;
  }

  get permitBundleFile() {
    return PERMIT_BUNDLE_FILE;
  }

  get runPlaceholder() {
    return "<run>";
  }

  get permitCheckCommand() {
    return PERMIT_CHECK_COMMAND;
  }

  get controls() {
    return CONTROLS.map((control, position) => ({
      ...control,
      number: `Control ${position + 1}`,
      headingId: `control-${control.key}`,
      expanded: this.openKeys[control.key] ? "true" : "false",
      proofs: control.proofs.map((proof, index) => ({
        ...proof,
        key: `${control.key}-proof-${index + 1}`,
        target: proof.internal ? undefined : "_blank",
        rel: proof.internal ? undefined : "noopener noreferrer",
        external: !proof.internal
      }))
    }));
  }
}
