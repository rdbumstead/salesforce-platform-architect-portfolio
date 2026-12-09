/**
 * @description       : Unit tests for contactLinks: the heading, LinkedIn and GitHub from the
 *                      footer's read only when set and safe, this site's code always last, every
 *                      link in a new tab that says so, and no email or phone anywhere.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @Created           : 12/09/2026
 **/
import { createElement } from "@lwc/engine-dom";
import ContactLinks from "c/contactLinks";
import getLinks from "@salesforce/apex/FooterController.getLinks";
import { REPO_URL } from "c/footer";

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
  Array.from(element.shadowRoot.querySelectorAll("a.row")).map((a) => ({
    key: a.dataset.id,
    href: a.getAttribute("href"),
    text: a.textContent.replace(/\s+/g, " ").trim()
  }));

describe("c-contact-links", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
  });

  it("names the pane and always lists this site's code", () => {
    const element = render();
    expect(element.shadowRoot.querySelector("h2").textContent.trim()).toBe(
      "Other ways to reach me"
    );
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
    element.shadowRoot.querySelectorAll("a.row").forEach((a) => {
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

  it("never shows an email address or a phone number", async () => {
    const element = render();
    getLinks.emit({ linkedInUrl: "https://www.linkedin.com/in/example" });
    await flush();
    expect(element.shadowRoot.textContent).not.toMatch(/@[a-z]+\.[a-z]/i);
    rows(element).forEach((row) => expect(row.href).toMatch(/^https:\/\//));
  });
});
