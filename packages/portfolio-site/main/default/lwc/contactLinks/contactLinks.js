/**
 * @description       : The "Other ways to reach me" pane on the Contact page, placed after the
 *                      contact form in the Contact view. It lists the same links the footer
 *                      shows, each with one plain line on what it is for: LinkedIn and GitHub
 *                      from FooterController.getLinks (each only when set and safe), then this
 *                      site's code on GitHub, which is always there. Every link opens in a new
 *                      tab and says so to a screen reader. The pane never shows an email address
 *                      or a phone number, so the form stays the one way to write to me here.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @trailhead         : https://www.salesforce.com/trailblazer/rbumstead
 * @Created           : 12/09/2026
 **/
import { LightningElement, wire } from "lwc";
import getLinks from "@salesforce/apex/FooterController.getLinks";
import { REPO_URL } from "c/footer";
import { toExternalUrl } from "c/externalUrl";

/** The pane's heading. */
export const HEADING = "Other ways to reach me";

export default class ContactLinks extends LightningElement {
  linkedInUrl = null;
  gitHubUrl = null;

  @wire(getLinks)
  wiredLinks({ data }) {
    this.linkedInUrl = toExternalUrl(data && data.linkedInUrl) || null;
    this.gitHubUrl = toExternalUrl(data && data.gitHubUrl) || null;
  }

  get heading() {
    return HEADING;
  }

  /** The rows in order, each only when its address is known. */
  get links() {
    const rows = [];
    if (this.linkedInUrl) {
      rows.push({
        key: "linkedin",
        label: "LinkedIn",
        note: "For introductions",
        href: this.linkedInUrl
      });
    }
    if (this.gitHubUrl) {
      rows.push({
        key: "github",
        label: "GitHub",
        note: "My public work",
        href: this.gitHubUrl
      });
    }
    rows.push({
      key: "repo",
      label: "This site's code",
      note: "The code behind this site, on GitHub",
      href: REPO_URL
    });
    return rows;
  }
}
