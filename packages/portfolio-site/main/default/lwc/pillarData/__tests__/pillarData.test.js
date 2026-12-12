/**
 * @description       : Unit tests for the pillarData service module.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @Created           : 10/21/2026
 **/
import {
  ACTIVE_CERTIFICATIONS,
  PROOF_POINTS,
  PILLARS,
  RAIL_SUB_PILLS,
  LIVE_PILLARS,
  COMING_PILLARS,
  pillarByLetter,
  SALESFORCE_START_YEAR,
  salesforceSince,
  TOUR_MINUTES,
  TOUR_STOPS,
  TOUR_TASK_MAX,
  GLASSOPS_STOP,
  PILLAR_DEFINITION,
  TESTIMONIALS_MENU_MIN
} from "c/pillarData";

jest.mock(
  "@salesforce/community/basePath",
  () => ({ __esModule: true, default: "/portfolio" }),
  { virtual: true }
);

// Route URLs as each route's urlPrefix in the site bundle. Short SAS names as in the mockup and heroBanner.
const EXPECTED = [
  [
    "A",
    "Business Architecture",
    "Business Architecture",
    "/portfolio/business-architecture",
    false,
    "Process and data, education provider"
  ],
  [
    "B",
    "Solution Architecture",
    "Solution Architecture",
    "/portfolio/nonprofit-solutions",
    false,
    "Platform choice, literacy nonprofit"
  ],
  [
    "C",
    "API Lab",
    "Work Experience Verification API",
    "/portfolio/api-lab",
    false,
    "Work Experience Verification API"
  ],
  [
    "D",
    "AI Lab",
    "AI & Innovation",
    "/portfolio/ai-lab",
    false,
    "AI & Innovation"
  ],
  [
    "E",
    "Delivery",
    "Agile Delivery & DevOps",
    "/portfolio/delivery",
    false,
    "Agile Delivery & DevOps"
  ],
  [
    "F",
    "Governance",
    "Governance & Change Control",
    "/portfolio/governance",
    false,
    "Proof for each governed deploy"
  ]
];

describe("c/pillarData", () => {
  it("lists the six pillars A to F in order with their route hrefs", () => {
    expect(PILLARS).toHaveLength(6);
    PILLARS.forEach((pillar, index) => {
      const [letter, pageLabel, sasName, href, inProgress, menuNote] =
        EXPECTED[index];
      expect(pillar.letter).toBe(letter);
      expect(pillar.pageLabel).toBe(pageLabel);
      expect(pillar.sasName).toBe(sasName);
      expect(pillar.menuNote).toBe(menuNote);
      expect(pillar.href).toBe(href);
      expect(pillar.inProgress).toBe(inProgress);
    });
  });

  it("never repeats the page name as its menu note, and names no client", () => {
    PILLARS.forEach((pillar) => {
      expect(pillar.menuNote.length).toBeGreaterThan(0);
      expect(pillar.menuNote).not.toBe(pillar.pageLabel);
    });
    expect(pillarByLetter("A").menuNote).toMatch(/education provider/);
    expect(pillarByLetter("B").menuNote).toMatch(/nonprofit/);
  });

  it("gives every pillar a summary, a tour line and at least one tag", () => {
    PILLARS.forEach((pillar) => {
      expect(pillar.summary.length).toBeGreaterThan(0);
      expect(pillar.tour.length).toBeGreaterThan(0);
      expect(pillar.tags.length).toBeGreaterThan(0);
    });
  });

  it("carries a code line only for pillar C", () => {
    const withCode = PILLARS.filter((pillar) => pillar.code);
    expect(withCode.map((pillar) => pillar.letter)).toEqual(["C"]);
    expect(withCode[0].code).toBe("GET /sapi/health  200");
  });

  it("uses unique keys and letters", () => {
    expect(new Set(PILLARS.map((pillar) => pillar.key)).size).toBe(6);
    expect(new Set(PILLARS.map((pillar) => pillar.letter)).size).toBe(6);
  });

  it("is frozen so no consumer can change the shared list", () => {
    expect(Object.isFrozen(PILLARS)).toBe(true);
    expect(Object.isFrozen(PILLARS[0])).toBe(true);
    expect(Object.isFrozen(PILLARS[0].tags)).toBe(true);
  });

  it("finds a pillar by letter in either case", () => {
    expect(pillarByLetter("D").pageLabel).toBe("AI Lab");
    expect(pillarByLetter("e").pageLabel).toBe("Delivery");
    expect(pillarByLetter(" c ").pageLabel).toBe("API Lab");
  });

  it("returns undefined for an unknown or missing letter", () => {
    expect(pillarByLetter("G")).toBeUndefined();
    expect(pillarByLetter("")).toBeUndefined();
    expect(pillarByLetter(undefined)).toBeUndefined();
    expect(pillarByLetter(3)).toBeUndefined();
  });

  it("has all six pillars live and none coming", () => {
    expect(LIVE_PILLARS.map((pillar) => pillar.letter)).toEqual([
      "A",
      "B",
      "C",
      "D",
      "E",
      "F"
    ]);
    expect(COMING_PILLARS).toHaveLength(0);
    expect(PILLARS.filter((pillar) => pillar.inProgress)).toHaveLength(0);
    expect(Object.isFrozen(LIVE_PILLARS)).toBe(true);
    expect(Object.isFrozen(COMING_PILLARS)).toBe(true);
  });

  it("names no client in the pillar A and B copy and says nothing is being built", () => {
    const copy = PILLARS.map((pillar) =>
      [pillar.summary, pillar.tour, ...pillar.tags].join(" ")
    ).join(" ");
    expect(copy).not.toMatch(
      /being built|coming|college|MCC|GLA|Metropolitan|Greenville/i
    );
  });

  it("keeps the pillar A and B summaries and tags", () => {
    expect(pillarByLetter("A").summary).toBe(
      "How an employer hub for an education provider models a business process and its data."
    );
    expect(pillarByLetter("B").summary).toBe(
      "A solution design, decision matrix and cost comparison for an adult literacy nonprofit."
    );
    expect(pillarByLetter("A").tags).toEqual(["Employer Hub", "Data model"]);
    expect(pillarByLetter("B").tags).toEqual([
      "Solution design",
      "Decision matrix"
    ]);
  });

  it("gives pillar C the API reference sub link and no other pillar any", () => {
    const withLinks = PILLARS.filter((pillar) => pillar.subLinks.length);
    expect(withLinks.map((pillar) => pillar.letter)).toEqual(["C"]);
    expect(withLinks[0].subLinks).toEqual([
      {
        key: "api-reference",
        label: "API reference",
        url: "api-lab/reference",
        href: "/portfolio/api-lab/reference"
      }
    ]);
    expect(Object.isFrozen(withLinks[0].subLinks[0])).toBe(true);
  });

  it("lists the two rail sub pills, each on a real pillar and a route of its own", () => {
    expect(
      RAIL_SUB_PILLS.map((sub) => [sub.key, sub.parent, sub.url, sub.href])
    ).toEqual([
      [
        "api-reference",
        "api-lab",
        "api-lab/reference",
        "/portfolio/api-lab/reference"
      ],
      ["glassops", "governance", "glassops", "/portfolio/glassops"]
    ]);
    RAIL_SUB_PILLS.forEach((sub) => {
      expect(PILLARS.some((pillar) => pillar.key === sub.parent)).toBe(true);
      expect(Object.isFrozen(sub)).toBe(true);
      expect(sub.short.length).toBeLessThanOrEqual(sub.label.length);
    });
    expect(RAIL_SUB_PILLS.map((sub) => sub.keepsEyebrow)).toEqual([
      false,
      true
    ]);
  });

  it("holds the hero proof strip once, frozen, with the certification count in it", () => {
    expect(PROOF_POINTS).toEqual([
      "On Salesforce since 2017",
      "7 active Salesforce certifications"
    ]);
    expect(PROOF_POINTS).toContain(ACTIVE_CERTIFICATIONS);
    expect(Object.isFrozen(PROOF_POINTS)).toBe(true);
  });

  it("builds the start line from a year, and from the fallback for anything else", () => {
    expect(SALESFORCE_START_YEAR).toBe(2017);
    expect(salesforceSince(2018)).toBe("On Salesforce since 2018");
    expect(salesforceSince(undefined)).toBe("On Salesforce since 2017");
    expect(salesforceSince("2018")).toBe("On Salesforce since 2017");
    expect(salesforceSince(0)).toBe("On Salesforce since 2017");
  });

  it("gives each stop its approved task line, at most 70 characters", () => {
    expect(TOUR_TASK_MAX).toBe(70);
    expect(PILLARS.map((pillar) => pillar.tour)).toEqual([
      "Open a dashboard image, then find Account in the live data model.",
      "Move one weight in the matrix and watch the ranking change.",
      "Press Execute GET and find X-Request-Id and X-RateLimit-Limit.",
      "Paste a job posting, press Generate, read the letter (about 40 s).",
      "Find In Progress on the Jira board, then the latest commit below.",
      "Open a deploy's run link, then read its checks and approver."
    ]);
    PILLARS.forEach((pillar) => {
      expect(pillar.tour.length).toBeLessThanOrEqual(TOUR_TASK_MAX);
    });
  });

  it("gives each stop its own minutes and sums them over the live stops", () => {
    expect(PILLARS.map((pillar) => pillar.tourMinutes)).toEqual([
      2, 3, 1, 3, 1, 2
    ]);
    expect(TOUR_MINUTES).toBe(14);
    expect(TOUR_MINUTES).toBe(
      TOUR_STOPS.reduce((total, stop) => total + stop.tourMinutes, 0)
    );
  });

  it("ends the tour at GlassOps, a stop with no letter that is not a pillar", () => {
    expect(TOUR_STOPS.map((stop) => stop.key)).toEqual([
      ...LIVE_PILLARS.map((pillar) => pillar.key),
      "glassops"
    ]);
    expect(GLASSOPS_STOP.letter).toBe("");
    expect(PILLARS.map((pillar) => pillar.key)).not.toContain("glassops");
    expect(GLASSOPS_STOP.tour.length).toBeLessThanOrEqual(TOUR_TASK_MAX);
    expect(GLASSOPS_STOP.anchored).toBe(false);
  });

  it("gives every pillar a one word short name for the rail", () => {
    expect(PILLARS.map((pillar) => pillar.shortLabel)).toEqual([
      "Business",
      "Solution",
      "API Lab",
      "AI Lab",
      "Delivery",
      "Governance"
    ]);
  });

  it("holds the one Testimonials rule and the one definition of a pillar", () => {
    expect(TESTIMONIALS_MENU_MIN).toBe(3);
    expect(PILLAR_DEFINITION).toMatch(/^A pillar is/);
    expect(PILLAR_DEFINITION).not.toMatch(/[\u2014;]/);
  });
});
