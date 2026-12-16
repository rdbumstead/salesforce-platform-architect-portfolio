/**
 * @description       : Unit tests for contactLinks: what I am looking for and the reply time in
 *                      the exact words, my email address as a mailto link, the resume link, the
 *                      no references line, then the headings, LinkedIn and GitHub from the footer's
 *                      read only when set and safe, this site's code always last, every outside
 *                      link in a new tab that says so, and no phone number anywhere.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @Created           : 12/09/2026
 **/
import { createElement } from "@lwc/engine-dom";
import ContactLinks from "c/contactLinks";
import getLinks from "@salesforce/apex/FooterController.getLinks";
import { REPO_URL } from "c/footer";
import { EMAIL_ADDRESS, LOOKING_TEXT, REPLY_TEXT } from "c/contactLinks";

jest.mock(
  "@salesforce/apex/FooterController.getLinks",
  () => {
    const { createApexTestWireAdapter } = require("@salesforce/sfdx-lwc-jest");
    return { default: createApexTestWireAdapter(jest.fn()) };
  },
  { virtual: true }
);

jest.mock(
  "@salesforce/community/basePath",
  () => ({ __esModule: true, default: "" }),
  { virtual: true }
);

const flush = () => Promise.resolve();

function render() {
  const element = createElement("c-contact-links", { is: ContactLinks });
  document.body.appendChild(element);
  return element;
}

const rows = (element) =>
  Array.from(element.shadowRoot.querySelectorAll(".other-rows a.row")).map(
    (a) => ({
      key: a.dataset.id,
      href: a.getAttribute("href"),
      text: a.textContent.replace(/\s+/g, " ").trim()
    })
  );

describe("c-contact-links", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
  });

  it("says what I am looking for and how fast I reply, in my own words", () => {
    const element = render();
    const text = (id) =>
      element.shadowRoot.querySelector(`[data-id="${id}"]`).textContent.trim();
    expect(text("looking")).toBe(
      "Open to short Salesforce contracts for schools and nonprofits, remote or around Toledo."
    );
    expect(text("reply")).toBe("I reply within two working days.");
    expect(LOOKING_TEXT).toBe(text("looking"));
    expect(REPLY_TEXT).toBe(text("reply"));
    expect(
      element.shadowRoot.querySelector('[data-id="references"]')
    ).toBeNull();
    expect(element.shadowRoot.textContent).not.toMatch(/references/i);
    expect(
      element.shadowRoot
        .querySelector('[data-id="looking-heading"]')
        .textContent.trim()
    ).toBe("What I am looking for");
  });

  it("links my email address as mailto and the resume page, both in this tab", () => {
    const element = render();
    const email = element.shadowRoot.querySelector('a[data-id="email"]');
    expect(EMAIL_ADDRESS).toBe("Ryan@ryanbumstead.com");
    expect(email.getAttribute("href")).toBe("mailto:Ryan@ryanbumstead.com");
    expect(email.textContent).toContain("Ryan@ryanbumstead.com");
    expect(email.hasAttribute("target")).toBe(false);
    const resume = element.shadowRoot.querySelector('a[data-id="resume"]');
    expect(resume.getAttribute("href")).toBe("/resume");
    expect(resume.textContent).toContain("PDF");
    expect(resume.hasAttribute("target")).toBe(false);
  });

  it("names the pane and always lists this site's code", () => {
    const element = render();
    expect(
      element.shadowRoot
        .querySelector('[data-id="other-heading"]')
        .textContent.trim()
    ).toBe("Other ways to reach me");
    expect(rows(element)).toEqual([
      {
        key: "repo",
        href: REPO_URL,
        text: "This site's code: The code behind this site, on GitHub, opens in a new tab↗"
      }
    ]);
  });

  it("lists LinkedIn and GitHub from the footer's read, in that order, each in a new tab", async () => {
    const element = render();
    getLinks.emit({
      linkedInUrl: "https://www.linkedin.com/in/example",
      gitHubUrl: "https://github.com/example"
    });
    await flush();
    expect(rows(element).map((row) => row.key)).toEqual([
      "linkedin",
      "github",
      "repo"
    ]);
    expect(rows(element)[0].href).toBe("https://www.linkedin.com/in/example");
    element.shadowRoot.querySelectorAll(".other-rows a.row").forEach((a) => {
      expect(a.getAttribute("target")).toBe("_blank");
      expect(a.getAttribute("rel")).toBe("noopener noreferrer");
    });
  });

  it("leaves out a link that is not a safe web address", async () => {
    const element = render();
    // The script address is the input under test, proving an unsafe link never shows.
    // eslint-disable-next-line no-script-url
    getLinks.emit({ linkedInUrl: "javascript:alert(1)", gitHubUrl: "" });
    await flush();
    expect(rows(element).map((row) => row.key)).toEqual(["repo"]);
  });

  it("shows only my one email address and no phone number, and every outside link is https", async () => {
    const element = render();
    getLinks.emit({ linkedInUrl: "https://www.linkedin.com/in/example" });
    await flush();
    const mailto = Array.from(
      element.shadowRoot.querySelectorAll('a[href^="mailto:"]')
    ).map((link) => link.getAttribute("href"));
    expect(mailto).toEqual(["mailto:Ryan@ryanbumstead.com"]);
    expect(element.shadowRoot.textContent.match(/@/g)).toHaveLength(1);
    expect(element.shadowRoot.textContent).not.toMatch(/\+?\d[\d\s().-]{8,}\d/);
    rows(element).forEach((row) => expect(row.href).toMatch(/^https:\/\//));
  });
});
