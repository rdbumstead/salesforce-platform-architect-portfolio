/**
 * @description       : The one list of the six portfolio pillars, and the home page's proof
 *                      points. A service module with no template. siteBuildSection,
 *                      portfolioThemeLayout, heroBanner, homeTestimonials and tourBar import it.
 *                      Nobody else edits it. Text follows the agreed home mockup, route URLs follow
 *                      the urlPrefix of each route in the Portfolio1 site bundle.
 *                      The naming scheme lives here. A pillar is one of six areas of the job, and
 *                      PILLAR_DEFINITION says what a pillar is, once, in the header menu. A pillar goes
 *                      by its name and no letter is shown anywhere on the site. The case studies
 *                      go by their names with no numbers. GlassOps is a case study and a tour stop
 *                      and is not a pillar, so it has no letter. The tour visits the six pillars and
 *                      then GlassOps (TOUR_STOPS). The rule for showing the Testimonials link
 *                      (TESTIMONIALS_MENU_MIN) is here so the header and the footer read one number.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @trailhead         : https://www.salesforce.com/trailblazer/rbumstead
 * @Created           : 10/21/2026
 **/
import basePath from "@salesforce/community/basePath";
import { IS_STATIC } from "c/siteHost";

/**
 * Builds a site relative href from the community base path and a route URL.
 * @param {string} url route URL
 * @returns {string} href
 */
function toHref(url) {
  return `${basePath || ""}/${url}`;
}

const SOURCE = [
  {
    key: "business-architecture",
    shortLabel: "Business",
    letter: "A",
    pageLabel: "Business Architecture",
    sasName: "Business Architecture",
    menuNote: "Process and data, education provider",
    url: "business-architecture",
    summary:
      "How an employer hub for an education provider models a business process and its data.",
    staticSummary:
      "How an employer hub for an education provider models a business process and its data. The page is built from records in my org.",
    tour: "Open a dashboard image, then find Account in the live data model.",
    tourMinutes: 2,
    tags: ["Employer Hub", "Data model"],
    inProgress: false
  },
  {
    key: "nonprofit-solutions",
    shortLabel: "Solution",
    letter: "B",
    pageLabel: "Solution Architecture",
    sasName: "Solution Architecture",
    menuNote: "Platform choice, literacy nonprofit",
    url: "nonprofit-solutions",
    summary:
      "A solution design, decision matrix and cost comparison for an adult literacy nonprofit.",
    staticSummary:
      "A solution design, decision matrix and cost comparison for an adult literacy nonprofit. The matrix runs in your browser.",
    tour: "Move one weight in the matrix and watch the ranking change.",
    tourMinutes: 3,
    tags: ["Solution design", "Decision matrix"],
    inProgress: false
  },
  {
    key: "api-lab",
    shortLabel: "API Lab",
    letter: "C",
    pageLabel: "API Lab",
    sasName: "Work Experience Verification API",
    menuNote: "Work Experience Verification API",
    url: "api-lab",
    summary: "Call the portfolio REST API and read the headers it returns.",
    tour: "Press Execute GET and find X-Request-Id and X-RateLimit-Limit.",
    tourMinutes: 1,
    tags: ["Apex REST", "OAuth 2.0", "OpenAPI"],
    inProgress: false,
    code: "GET /sapi/health  200",
    subLinks: [
      { key: "api-reference", label: "API reference", url: "api-lab/reference" }
    ]
  },
  {
    key: "ai-lab",
    shortLabel: "AI Lab",
    letter: "D",
    pageLabel: "AI Lab",
    sasName: "AI & Innovation",
    menuNote: "AI & Innovation",
    url: "ai-lab",
    summary: "Generate a cover letter grounded in the portfolio data.",
    tour: "Paste a job posting, press Generate, read the letter (about 40 s).",
    tourMinutes: 3,
    tags: ["Grounded generation", "Fallback chain"],
    inProgress: false
  },
  {
    key: "delivery",
    shortLabel: "Delivery",
    letter: "E",
    pageLabel: "Delivery",
    sasName: "Agile Delivery & DevOps",
    menuNote: "Agile Delivery & DevOps",
    url: "delivery",
    summary: "The Jira roadmap and the commits that shipped this site.",
    staticSummary:
      "The Jira roadmap and the commits that shipped this site, as of the last build.",
    tour: "Find In Progress on the Jira board, then the latest commit below.",
    tourMinutes: 1,
    tags: ["Jira", "GitHub Actions"],
    inProgress: false
  },
  {
    key: "governance",
    shortLabel: "Governance",
    letter: "F",
    pageLabel: "Governance",
    sasName: "Governance & Change Control",
    menuNote: "Proof for each governed deploy",
    url: "governance",
    summary:
      "How production change is controlled, with the approver, checks and run behind each deploy.",
    staticSummary:
      "How production change is controlled, with the approver, checks and run behind each deploy, as of the last build.",
    tour: "Open a deploy's run link, then read its checks and approver.",
    tourMinutes: 2,
    tags: ["Change control", "Signed permits"],
    inProgress: false
  }
];

/**
 * The six pillars, A to F, in tour order. Each entry is frozen, tags and sub links included.
 * Fields: key, letter, shortLabel, pageLabel, sasName, menuNote, url, href, summary, tour,
 * tourMinutes, tags, inProgress, subLinks, and code where a pillar has a code line to show.
 * shortLabel is the one word name the pillar rail shows on a phone. The letter is a key for the
 * tour and the analytics and is never shown.
 * sasName is the name the solution architecture document uses and the Project pillar label
 * formula repeats, so a test pins it. menuNote is the line under the name in the header menu.
 * tour is the stop's task line in the tour bar, at most TOUR_TASK_MAX characters, and doubles as
 * its "Show me" button. tourMinutes is the time the stop asks of a careful reader.
 * inProgress marks a pillar that is coming: the home page leaves it out of the cards and the
 * tour, and the header menu marks it "coming".
 */
export const PILLARS = Object.freeze(
  SOURCE.map(({ staticSummary, ...pillar }) =>
    Object.freeze({
      ...pillar,
      summary: IS_STATIC && staticSummary ? staticSummary : pillar.summary,
      href: toHref(pillar.url),
      tags: Object.freeze([...pillar.tags]),
      subLinks: Object.freeze(
        (pillar.subLinks || []).map((link) =>
          Object.freeze({ ...link, href: toHref(link.url) })
        )
      )
    })
  )
);

/** What a pillar is, said once, in the header menu. No letter marks a pillar anywhere on the site. */
export const PILLAR_DEFINITION =
  "A pillar is a page that shows one part of an architect's job working in my org, from the data model to the release gate.";

/**
 * The GlassOps story as a tour stop. It is a case study with its own page, not a pillar, so it
 * has no letter. anchored is true because the GlassOps page marks the first step of its chain,
 * the control its task line names, so the tour bar shows the line as a Show me button.
 */
export const GLASSOPS_STOP = Object.freeze({
  key: "glassops",
  letter: "",
  pageLabel: "GlassOps",
  url: "glassops",
  href: toHref("glassops"),
  summary: "The open source release pipeline behind every production deploy.",
  tour: "Open a step in the chain and read the record it hands on.",
  tourMinutes: 2,
  anchored: true
});

/**
 * The sub pills of the pillar rail: a second half joined to the pill of its parent pillar, each
 * half its own link. API Reference joins the API Lab and GlassOps joins Governance. The label is
 * the full name and the short is what a phone shows. keepsEyebrow marks a page that keeps its own
 * eyebrow in the case header instead of the parent pillar line. GlassOps is also listed in the
 * header menu on its own, so it is not one of the pillars' subLinks.
 */
export const RAIL_SUB_PILLS = Object.freeze(
  [
    {
      key: "api-reference",
      parent: "api-lab",
      label: "API Reference",
      short: "Reference",
      url: "api-lab/reference",
      keepsEyebrow: false
    },
    {
      key: "glassops",
      parent: "governance",
      label: "GlassOps",
      short: "GlassOps",
      url: "glassops",
      keepsEyebrow: true
    }
  ].map((link) => Object.freeze({ ...link, href: toHref(link.url) }))
);

/**
 * The year I started on Salesforce, used until ResumeController.getTimeline returns the
 * Salesforce_Start_Year setting, so the hero's proof strip paints at once. Keep it equal to
 * that record.
 */
export const SALESFORCE_START_YEAR = 2017;

/**
 * The proof strip's start line for a year: "On Salesforce since 2017".
 * @param {number} year the start year, or anything else for the fallback year
 * @returns {string} the line
 */
export function salesforceSince(year) {
  const shown =
    Number.isInteger(year) && year > 0 ? year : SALESFORCE_START_YEAR;
  return `On Salesforce since ${shown}`;
}

/**
 * The home hero's proof strip, in order, with the fallback year. Static, so it paints at once.
 * Each one was checked against my Trailhead profile. The count of active
 * certifications is here once, so every place that shows it agrees.
 */
export const ACTIVE_CERTIFICATIONS = "7 active Salesforce certifications";

/**
 * The chip text for a counted number of active certifications.
 * @param {number} count the count
 * @returns {string} the text
 */
export function activeCertificationsText(count) {
  return `${count} active Salesforce certifications`;
}
export const PROOF_POINTS = Object.freeze([
  salesforceSince(SALESFORCE_START_YEAR),
  ACTIVE_CERTIFICATIONS
]);

/** The longest a stop's task line may be, so it wraps to two lines at most on a phone. */
export const TOUR_TASK_MAX = 70;

/** The pillars a visitor can open today, in tour order. */
export const LIVE_PILLARS = Object.freeze(
  PILLARS.filter((pillar) => !pillar.inProgress)
);

/** The stops of the tour in order: the live pillars, then the GlassOps story. */
export const TOUR_STOPS = Object.freeze([...LIVE_PILLARS, GLASSOPS_STOP]);

/**
 * How long the tour takes: the sum of the stops' own minutes, so a stop going live or coming
 * out changes the total by itself. Every place that names the tour reads this.
 */
export const TOUR_MINUTES = TOUR_STOPS.reduce(
  (total, stop) => total + stop.tourMinutes,
  0
);

/**
 * The Testimonials page and its links stay out of the header and the footer until this many
 * are approved. Both read this one number.
 */
export const TESTIMONIALS_MENU_MIN = 3;

/** The pillars that are coming. */
export const COMING_PILLARS = Object.freeze(
  PILLARS.filter((pillar) => pillar.inProgress)
);

/**
 * Finds one pillar by its letter, case insensitive.
 * @param {string} letter A to F
 * @returns {object|undefined} the pillar, or undefined when no pillar has that letter
 */
export function pillarByLetter(letter) {
  if (typeof letter !== "string") {
    return undefined;
  }
  const wanted = letter.trim().toUpperCase();
  return PILLARS.find((pillar) => pillar.letter === wanted);
}
