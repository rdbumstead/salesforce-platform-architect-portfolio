/**
 * @description       : The pane beside the contact form on the Contact page. It opens with what
 *                      I am looking for and how fast I reply, then the ways to reach me
 *                      directly: my email address as a mailto link, a link to the resume page
 *                      (where Download PDF is the first button, because the PDF is written in
 *                      the browser and is not a file on the site), and a line that references
 *                      are available on request. Under that, "Other ways to reach me" lists the
 *                      same links the footer shows, each with one plain line on what it is for:
 *                      LinkedIn and GitHub from FooterController.getLinks (each only when set
 *                      and safe), then this site's code on GitHub, which is always there. Those
 *                      open in a new tab and say so to a screen reader. The pane shows no phone
 *                      number.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @trailhead         : https://www.salesforce.com/trailblazer/rbumstead
 * @Created           : 12/09/2026
 **/
import { LightningElement, wire } from "lwc";
import getLinks from "@salesforce/apex/FooterController.getLinks";
import basePath from "@salesforce/community/basePath";
import { REPO_URL } from "c/footer";
import { toExternalUrl } from "c/externalUrl";

/** The heading over what I am looking for and how to reach me directly. */
export const LOOKING_HEADING = "What I am looking for";

/** What I am looking for, in my own words. */
export const LOOKING_TEXT =
  "Open to Salesforce architect roles, remote or around Toledo, and short contracts.";

/** How long a reply takes. */
export const REPLY_TEXT = "I reply within two working days.";

/** The address people can write to, shown as typed. */
export const EMAIL_ADDRESS = "Ryan@ryanbumstead.com";

/** The resume page, where Download PDF is the first button. */
export const RESUME_PATH = "resume";

/** The line about references. */
export const REFERENCES_TEXT =
  "References are available on request. Ask in your message.";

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

  get lookingHeading() {
    return LOOKING_HEADING;
  }

  get lookingText() {
    return LOOKING_TEXT;
  }

  get replyText() {
    return REPLY_TEXT;
  }

  get referencesText() {
    return REFERENCES_TEXT;
  }

  /** The two direct ways to reach me, which stay on this site's own tab. */
  get directRows() {
    return [
      {
        key: "email",
        label: EMAIL_ADDRESS,
        note: "Email me directly",
        href: `mailto:${EMAIL_ADDRESS}`
      },
      {
        key: "resume",
        label: "My resume as a PDF",
        note: "Opens the resume page, where Download PDF is the first button",
        href: `${basePath || ""}/${RESUME_PATH}`
      }
    ];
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
