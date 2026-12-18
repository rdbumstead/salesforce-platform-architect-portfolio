/**
 * @description       : Skills page. A matrix by default: one row per category, one chip per
 *                      skill with its proficiency and the years it was used, worked out from the dates of the
 *                      roles linked through Experience_Skill__c and the projects linked through
 *                      Project_Skill__c, with time in both counted once. Years that come only from
 *                      projects carry a "project" marker. Selecting a chip opens its detail under
 *                      the chip's row, moves focus to the detail's heading and lists the roles, projects
 *                      and certifications that back it, with a line saying which kinds of evidence back
 *                      it. On desktop and tablet a "Matrix | Graph" switch opens a graph view that
 *                      loads the d3-force graph engine (c/graphEngine) on first open only, clusters skills by
 *                      category with the roles, projects and certifications on an outer ring, and draws
 *                      edges only for the hovered or selected node. Certifications come from
 *                      SkillGraphController, and a retired one shows, marked retired. Each skill carries
 *                      its evidence at rest: a ring whose weight counts the kinds of evidence behind it
 *                      (a role, a project, a certification, never the number of rows), and its lines
 *                      step up the same way when shown. A legend says what the weights mean.
 *                      Phones and narrow viewports get the matrix only and never request the engine.
 *                      Positions are computed once and drawn as SVG from this template. The ring radii
 *                      follow the node counts, and a label placement pass puts each label right, left,
 *                      above or below its node, wherever it covers no other label or node. A long
 *                      label wraps onto two lines at a space and is never cut. The graph
 *                      opens fitted to its content, Fit shows it whole again, and Reset layout puts every
 *                      dragged node back. The view eases about 250 ms only after a button press, and
 *                      moves at once under reduced motion. Nothing moves on its own. Pan and zoom
 *                      (d3-zoom) and node drag (d3-drag) come from the same engine. A background drag or
 *                      the arrow keys on the focused graph pan it, a plain wheel scrolls the page, Ctrl
 *                      with the wheel or a pinch zooms, and the view can zoom out past the fit. Dragged
 *                      nodes stay where they were put for the visit, kept in sessionStorage, and a
 *                      saved position for a node the data no longer has is dropped. A persona filter
 *                      sits above both views with the resume's personas, read from
 *                      Skill__c.Persona_Tag__c by a query of its own. It shows only once at least one
 *                      skill is tagged. The rule is the same in both views: a skill without the chosen
 *                      tag is left out, and so is a category left with no skill. The chips that drop out
 *                      fade first, except under reduced motion. The graph keeps every role, project and
 *                      certification and its computed positions, so a node never moves when the persona
 *                      changes. Skills also sit in three tiers, "Core", "Extended" and "Full
 *                      toolkit" (skillTiers.js), from Skill__c.Selection_Priority__c read by a
 *                      query of its own and the links behind each skill. The page opens on Core,
 *                      and a button group like the persona filter widens it to Core and Extended, then to every
 *                      skill. The choice shows only once at least one skill has a priority, and
 *                      the skills wait for that query so the page never narrows after it draws.
 *                      Both filters apply together, and one polite line counts what shows.
 *                      Each matrix category is a native details with its name and count in the summary.
 *                      Core Platform and Strategy start open and the rest collapsed, Expand all and
 *                      Collapse all sit with the filters, and a section keeps the state the visitor gave it
 *                      through every filter change. A skill's years draw as a bar scaled to the longest years
 *                      shown, which c/revealOnScroll grows when it comes into view. In the graph the roles,
 *                      projects and certifications sit exactly on the outer ring, one arc for each kind.
 *                      A "How to read the ratings and years" note opens the page body. It says what
 *                      years used means (the span of the roles and projects a skill is linked to,
 *                      overlap counted once, not days of hands on work) and lists the whole 1 to 5
 *                      scale from RATING_SCALE, so a reader never has to guess what a 3 means.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @trailhead         : https://www.salesforce.com/trailblazer/rbumstead
 * @Created           : 12/26/2025
 **/
import { LightningElement, wire } from "lwc";
// The site pins lightning/uiGraphQLApi. The lint rule prefers lightning/graphql, and that
// move is a separate change made for every GraphQL component at once.
// eslint-disable-next-line @lwc/lwc/newer-version-available
import { gql, graphql } from "lightning/uiGraphQLApi";
import FORM_FACTOR from "@salesforce/client/formFactor";
import getCertificationLinks from "@salesforce/apex/SkillGraphController.getCertificationLinks";
import {
  attachNodeDrag,
  attachPanZoom,
  boundsOf,
  fitTransform,
  layoutGraph,
  loadGraphEngine
} from "c/graphEngine";
import { EVENTS, trackEvent } from "c/analyticsService";
import { isReduced } from "c/motionPreference";
import { fillOnView } from "c/revealOnScroll";
import { watchMedia } from "c/mediaWatch";

/** The heading of the note that explains the ratings and the years. */
export const READING_HEADING = "How to read the ratings and years";

/** What the years figure on each skill counts. */
export const YEARS_DEFINITION =
  "Years used is the span of the roles and projects a skill is linked to, with overlapping time counted once. It is how long I had the skill in my work, not days of hands on use. A skill that comes only from projects says so.";

/** The whole 1 to 5 scale, the same words for every skill. */
export const RATING_SCALE = Object.freeze([
  { value: 1, text: "I have studied it or tried it in a practice org." },
  { value: 2, text: "I have used it with guidance, or on a small task." },
  { value: 3, text: "I use it on my own for routine work." },
  { value: 4, text: "I deliver with it on my own in production." },
  { value: 5, text: "I have led design and delivery with it in production." }
]);
import {
  DEFAULT_TIER_VIEW,
  TIER_VIEWS,
  isInView,
  linkCountOf,
  tierOf,
  tierView
} from "./skillTiers";

// Reads only fields the guest can read: the skill fields Portfolio_Guest grants, the required
// Category_Order__c, and the two Experience__c dates. GraphQL returns a field to the guest
// only when the guest has field level security on it.
const SKILL_NETWORK_QUERY = gql`
  query SkillNetworkGraph {
    uiapi {
      query {
        Skill__c(first: 200) {
          edges {
            node {
              Id
              Name {
                value
              }
              Category__c {
                value
              }
              Category_Order__c {
                value
              }
              Display_Name__c {
                value
              }
              Proficiency__c {
                value
              }
            }
          }
        }
        Project_Skill__c(first: 200) {
          edges {
            node {
              Id
              Project__c {
                value
              }
              Skill__c {
                value
              }
              Project__r {
                Name {
                  value
                }
                Start_Date__c {
                  value
                }
                Date_Completed__c {
                  value
                }
                Preview_Probe__c {
                  value
                }
              }
            }
          }
        }
        Experience_Skill__c(first: 200) {
          edges {
            node {
              Id
              Experience__c {
                value
              }
              Skill__c {
                value
              }
              Experience__r {
                Name {
                  value
                }
                Start_Date__c {
                  value
                }
                End_Date__c {
                  value
                }
                Is_Current_Role__c {
                  value
                }
              }
            }
          }
        }
      }
    }
  }
`;

// The persona tags in a query of their own. If the guest cannot read the field yet,
// only this query fails: the filter stays hidden and the skills still load.
const SKILL_PERSONAS_QUERY = gql`
  query SkillPersonaTags {
    uiapi {
      query {
        Skill__c(first: 200) {
          edges {
            node {
              Id
              Persona_Tag__c {
                value
              }
            }
          }
        }
      }
    }
  }
`;

// The selection priorities in a query of their own, for the tiers. If the guest cannot read the
// field, only this query fails: the tier choice stays hidden and every skill shows.
const SKILL_TIERS_QUERY = gql`
  query SkillSelectionPriority {
    uiapi {
      query {
        Skill__c(first: 200) {
          edges {
            node {
              Id
              Selection_Priority__c {
                value
              }
            }
          }
        }
      }
    }
  }
`;

const NARROW_VIEWPORT_QUERY = "(max-width: 767px)";
const ACTIONS_IN_BODY_QUERY = NARROW_VIEWPORT_QUERY;
const OTHER_CATEGORY = "Other";
const DAY_MS = 24 * 60 * 60 * 1000;
const YEAR_DAYS = 365.25;
// The sections that start open. Every other section starts collapsed. Matched without case.
const OPEN_SECTIONS = ["core platform", "strategy"];
const VIEW_MATRIX = "matrix";
const VIEW_GRAPH = "graph";

const KIND_LABELS = {
  skill: "Skill",
  role: "Role",
  project: "Project",
  certification: "Certification"
};

// The resume's personas: the same labels, values and order as PERSONA_OPTIONS in resumeBuilder.js,
// which a test checks. The value is the Persona_Tag__c value.
const PERSONA_OPTIONS = [
  { label: "Salesforce Engineer", value: "Engineer" },
  { label: "Platform Architect", value: "Architect" },
  { label: "Solution Consultant", value: "Consultant" }
];
const PERSONA_ALL = "";

// Graph geometry, in layout units. Rings are sized by their node counts: each category gets
// CATEGORY_ARC of the inner ring and each outer node OUTER_ARC of the outer ring, and the outer
// ring keeps CLUSTER_ROOM outside the inner one for the clusters. The layout box is the outer
// ring plus BOX_MARGIN all round. Tuned on production shaped data (layoutSpacing.test.js).
const CATEGORY_ARC = 140;
const CATEGORY_RING_MIN = 120;
const OUTER_ARC = 100;
const CLUSTER_ROOM = 170;
// The skills decide how big the ring is. Each skill claims this much area of the cluster in
// the first pass, and once the skills have settled the ring is set RING_GAP outside the one
// furthest from the centre, so the evidence reads as outside the skills at any skill count.
const SKILL_AREA = 13000;
const RING_GAP = 90;
// What a skill's evidence ring adds to its radius at most: the gap of 2 and the width of 3.
const SKILL_EVIDENCE_ROOM = 5;
const BOX_MARGIN = 40;
const WORK_RADIUS = 10;
// A label longer than this wraps onto a second line at a space. Labels are never cut.
const LINE_MAX = 22;
// A label longer than this is shortened with an ellipsis. The tooltip keeps the full name.
const LABEL_MAX = 34;
// Certification names all open with this. The label leaves it out, the title and lists keep it.
const ERROR_TITLE = "The skills could not be loaded.";
const CERTIFICATION_PREFIX = /^Salesforce Certified\s+/i;
// A category label is drawn in its cluster. An unseen node of this radius per character holds
// the label's place, so skills settle round the label instead of under it (13px mono, 0.6em
// a character, a circle 0.6 of the label's half width).
const CATEGORY_RADIUS_PER_CHAR = 2.34;

// The drawn view: a fixed box the content is fitted into, so the canvas keeps one shape at
// every width (the SVG is 100% wide with its height from this ratio).
const VIEW_WIDTH = 1280;
const VIEW_HEIGHT = 800;
const VIEW_EXTENT = [
  [0, 0],
  [VIEW_WIDTH, VIEW_HEIGHT]
];
// Space kept round the content when it is fitted, in view units.
const FIT_MARGIN = 24;
// The view zooms out to half the fitted scale and in to four times it.
const MIN_ZOOM_OF_FIT = 0.5;
const MAX_ZOOM_OF_FIT = 4;
// The pan limit: the content plus at least this margin on every side, in layout units.
const PAN_MARGIN = 120;
// At the fit the content fills the view, so the margin is also at least this share of the
// view, which lets a drag bring any edge of the graph to the middle of the box.
const PAN_VIEW_SHARE = 0.5;
// One arrow key press pans this far on screen, in view box units, at any zoom level.
const PAN_STEP = 40;
// Each arrow key moves the view that way, so the graph moves the other way.
const PAN_KEYS = Object.freeze({
  ArrowLeft: [PAN_STEP, 0],
  ArrowRight: [-PAN_STEP, 0],
  ArrowUp: [0, PAN_STEP],
  ArrowDown: [0, -PAN_STEP]
});
// A button press eases the view this long, unless motion is reduced.
const EASE_MS = 250;
// The chips that drop out on a persona change fade for this long before they leave.
const CHIP_FADE_MS = 200;

// Evidence: the ring weight round a skill for 1, 2 and 3 kinds, and the line weight when shown.
const EVIDENCE_RING_WIDTH = [0, 1, 2, 3];
const EVIDENCE_RING_GAP = 2;
const EVIDENCE_EDGE_CLASS = [
  "graph-edge",
  "graph-edge edge-weight-1",
  "graph-edge edge-weight-2",
  "graph-edge edge-weight-3"
];

// Label metrics, matching skillNetwork.css: node labels 12px sans at about 0.56em a
// character, category labels 13px mono at 0.6em. A box runs 0.75em above the first baseline
// and 0.25em below the last, and a second line sits LINE_HEIGHT under the first.
const NODE_FONT = 12;
const NODE_CHAR = 0.56 * NODE_FONT;
const LINE_HEIGHT = 14;
const CATEGORY_FONT = 13;
const CATEGORY_CHAR = 0.6 * CATEGORY_FONT;
const LABEL_GAP = 4;
// How far a label tries to sit beyond its node when every near spot is taken.
const FAR_STEP = 14;
// Spare room kept round a skill's label drawn at rest, since a label box is an estimate.
const REST_LABEL_PAD = 4;
// A label is drawn at least this many pixels tall on screen, so a wide graph fitted into a
// narrow box (about 820 px) stays readable. The labels grow by a scale in layout units, up to
// LABEL_SCALE_MAX, and the placement and the fit use the grown size, so labels still keep clear.
const LABEL_MIN_PX = 11.5;
const LABEL_SCALE_MAX = 2.4;
// A label stays attached to its dot: the gap from the dot's centre to the label box is at most
// this many label font sizes. A spot further out is never used, so a label never floats.
const LABEL_ATTACH = 1.5;
// The resize handler waits this long after the last resize before it settles the labels again.
const RESIZE_MS = 150;

// sessionStorage key for the dragged positions of this visit.
export const POSITIONS_KEY = "skillNetwork.positions";

function fieldValue(record, field) {
  return record && record[field] ? record[field].value : null;
}

function rowsOf(data, objectName) {
  const connection = data?.uiapi?.query?.[objectName];
  return connection && Array.isArray(connection.edges)
    ? connection.edges.map((edge) => edge.node).filter(Boolean)
    : [];
}

// A date only value ("2020-03-01") as UTC midnight in milliseconds, or null.
function parseDay(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}/.test(value)) {
    return null;
  }
  const time = Date.parse(`${value.slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(time) ? null : time;
}

function todayUtc() {
  const now = new Date();
  return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
}

// The [start, end] of a dated stretch in milliseconds, or null. A stretch with no start date is
// left out, one with no end date counts to today, and one that ends before it starts is left out.
function spanOf(startDate, endDate, today, runsToToday) {
  const start = parseDay(startDate);
  if (start === null) {
    return null;
  }
  const end = runsToToday || !endDate ? today : parseDay(endDate);
  return end === null || end < start ? null : [start, end];
}

// Years a skill was used: the union of the date ranges of its roles and its projects, with
// overlaps merged so time in both a role and a project counts once. A role with no end date, or
// marked current, counts to today. A project with no end date is still active and counts to
// today. A role or project with no start date is left out. Returns null when nothing dated is
// linked, otherwise the years and whether they come from projects alone, with no role span.
function yearsUsed(roles, projects, today) {
  const roleRanges = roles
    .map((role) =>
      spanOf(role.startDate, role.endDate, today, role.isCurrent === true)
    )
    .filter(Boolean);
  const projectRanges = projects
    .map((project) => spanOf(project.startDate, project.endDate, today, false))
    .filter(Boolean);
  const ranges = [...roleRanges, ...projectRanges].sort((x, y) => x[0] - y[0]);
  if (!ranges.length) {
    return null;
  }
  let total = 0;
  let [currentStart, currentEnd] = ranges[0];
  ranges.slice(1).forEach(([start, end]) => {
    if (start <= currentEnd) {
      currentEnd = Math.max(currentEnd, end);
    } else {
      total += currentEnd - currentStart;
      currentStart = start;
      currentEnd = end;
    }
  });
  total += currentEnd - currentStart;
  return {
    years: total / DAY_MS / YEAR_DAYS,
    projectsOnly: roleRanges.length === 0
  };
}

function yearsLabel(years) {
  if (years === null) {
    return "";
  }
  if (years < 1) {
    return "under 1 yr";
  }
  const rounded = years.toFixed(1);
  return rounded === "1.0" ? "1.0 yr" : `${rounded} yrs`;
}

// Everything besides time worked that backs a skill, each shown beside the years: "Certified 2024"
// from the newest year a linked certification that is not retired was earned, then "Project" or "3 projects". A
// certification, a project and years in a role are different evidence, so a chip shows every one
// it has. Years count the dated time of a skill's roles and projects, and a skill with neither
// never gets one.
function evidenceParts(skill) {
  const parts = [];
  if (skill.certifiedYear !== null) {
    parts.push({
      key: "certification",
      text: skill.certifiedRetired
        ? `Certified ${skill.certifiedYear} (retired)`
        : `Certified ${skill.certifiedYear}`,
      spoken: skill.certifiedRetired
        ? `certified in ${skill.certifiedYear}, retired certification`
        : `certified in ${skill.certifiedYear}`
    });
  }
  const projects = skill.projectIds.length;
  if (projects > 0) {
    parts.push({
      key: "projects",
      text: projects === 1 ? "Project" : `${projects} projects`,
      spoken:
        projects === 1 ? "used on a project" : `used on ${projects} projects`
    });
  }
  return parts;
}

// The years in words for a screen reader. Years that come only from projects say so.
// The evidence parts with a class each. The project item of a skill whose years come only from
// projects carries chip-evidence-dup, which the phone layout hides because the marker says it.
function evidenceWithClasses(skill) {
  return evidenceParts(skill).map((part) => ({
    ...part,
    className:
      part.key === "projects" && skill.yearsFromProjectsOnly === true
        ? "chip-evidence chip-evidence-dup"
        : "chip-evidence"
  }));
}

// True when the project item is the only evidence and the marker already says it.
function lonePhoneDuplicate(skill) {
  const parts = evidenceParts(skill);
  return (
    skill.years !== null &&
    skill.yearsFromProjectsOnly === true &&
    parts.length === 1 &&
    parts[0].key === "projects"
  );
}

function yearsSpoken(years, projectsOnly) {
  if (years === null) {
    return "";
  }
  const suffix = projectsOnly ? " on projects only" : "";
  if (years < 1) {
    return `used for under 1 year${suffix}`;
  }
  return `used for ${years.toFixed(1)} years${suffix}`;
}

function evidenceSpoken(skill) {
  return evidenceParts(skill)
    .map((part) => part.spoken)
    .join(", ");
}

// The year a skill's certification label shows: the newest earned year among its linked
// certifications that are not retired, so a retired one never outranks a current one even when it
// is newer. A skill whose linked certifications are all retired shows the newest retired year,
// marked retired. A skill with a current certification that carries no year shows none, rather
// than a retired year that would read as current. Null when no linked certification has a year.
export function certifiedYearOf(certificationIds, certifications) {
  const linked = certificationIds
    .map((id) => certifications.get(id))
    .filter(Boolean);
  const newest = (list) => {
    const years = list
      .map((certification) => certification.earnedYear)
      .filter((year) => Number.isInteger(year));
    return years.length ? Math.max(...years) : null;
  };
  const current = linked.filter((certification) => !certification.isRetired);
  if (current.length > 0) {
    const year = newest(current);
    return year === null ? null : { year, isRetired: false };
  }
  const year = newest(linked);
  return year === null ? null : { year, isRetired: true };
}

function summaryOf(skill, years) {
  const parts = [
    `Proficiency ${skill.proficiency} of 5`,
    years
      ? `${years} used${skill.yearsFromProjectsOnly ? " on projects" : ""}`
      : "",
    evidenceSpoken(skill)
  ].filter(Boolean);
  return `${parts.join(", ")}.`;
}

function byName(a, b) {
  return a.name.localeCompare(b.name);
}

/**
 * Splits a label into one or two lines. A label over LINE_MAX characters breaks at the space
 * that leaves the longer line shortest, so the two lines come out close in length. A label
 * with no space stays on one line.
 * @param {string} text the whole label
 * @returns {Array<string>} the lines, top first
 */
export function labelLines(text) {
  if (text.length <= LINE_MAX) {
    return [text];
  }
  let best;
  for (let i = text.indexOf(" "); i !== -1; i = text.indexOf(" ", i + 1)) {
    const longer = Math.max(i, text.length - i - 1);
    if (!best || longer < best.longer) {
      best = { at: i, longer };
    }
  }
  return best ? [text.slice(0, best.at), text.slice(best.at + 1)] : [text];
}

/**
 * Shortens a label that would run past two lines. The cut falls at a space and ends in an
 * ellipsis, and the full name stays in the node's tooltip.
 * @param {string} text the whole label
 * @returns {string} the label, or its start and an ellipsis
 */
export function shortLabel(text) {
  if (text.length <= LABEL_MAX) {
    return text;
  }
  const cut = text.slice(0, LABEL_MAX - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > LINE_MAX ? cut.slice(0, space) : cut).trimEnd()}…`;
}

function labelOf(node) {
  const name =
    node.kind === "certification"
      ? node.name.replace(CERTIFICATION_PREFIX, "")
      : node.name;
  return shortLabel(name || node.name);
}

function certificationText(certification) {
  return certification.isRetired
    ? `${certification.name} (retired)`
    : certification.name;
}

// The kinds of evidence behind a skill, 0 to 3, counted by kind and never by rows.
function evidenceOf(skill) {
  return (
    (skill.roleIds.length > 0 ? 1 : 0) +
    (skill.projectIds.length > 0 ? 1 : 0) +
    (skill.certificationIds.length > 0 ? 1 : 0)
  );
}

function countOf(count, one, many) {
  return `${count} ${count === 1 ? one : many}`;
}

function joinKinds(parts) {
  if (parts.length < 2) {
    return parts.join("");
  }
  return `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

// "Backed by 4 roles, 1 project and 4 certifications." The counts are the lengths of the lists
// the detail panel shows under it. A skill whose only certifications are retired says
// "retired certifications". Empty for a skill with no evidence.
export function evidenceSentence(skill, certifications) {
  const parts = [];
  if (skill.roleIds.length) {
    parts.push(countOf(skill.roleIds.length, "role", "roles"));
  }
  if (skill.projectIds.length) {
    parts.push(countOf(skill.projectIds.length, "project", "projects"));
  }
  const held = skill.certificationIds.length;
  if (held) {
    const allRetired = skill.certificationIds.every(
      (id) => certifications.get(id) && certifications.get(id).isRetired
    );
    parts.push(
      countOf(
        held,
        allRetired ? "retired certification" : "certification",
        allRetired ? "retired certifications" : "certifications"
      )
    );
  }
  return parts.length ? `Backed by ${joinKinds(parts)}.` : "";
}

// Turns the GraphQL payload and the certification links into skills, roles, projects,
// certifications and the links between them. A junction row whose skill is not in the skill
// result is dropped, so every link has both ends.
function buildModel(data, certificationLinks, today) {
  const skills = new Map();
  rowsOf(data, "Skill__c").forEach((row) => {
    const name =
      fieldValue(row, "Display_Name__c") ||
      fieldValue(row, "Name") ||
      "Unnamed skill";
    const order = Number(fieldValue(row, "Category_Order__c"));
    const proficiency = Math.round(Number(fieldValue(row, "Proficiency__c")));
    skills.set(row.Id, {
      id: row.Id,
      name,
      category: fieldValue(row, "Category__c") || OTHER_CATEGORY,
      categoryOrder:
        fieldValue(row, "Category_Order__c") !== null && Number.isFinite(order)
          ? order
          : Number.MAX_SAFE_INTEGER,
      proficiency: Number.isFinite(proficiency)
        ? Math.min(Math.max(proficiency, 0), 5)
        : 0,
      roleIds: [],
      projectIds: [],
      certificationIds: []
    });
  });

  const roles = new Map();
  const projects = new Map();
  const certifications = new Map();
  const links = [];

  rowsOf(data, "Experience_Skill__c").forEach((row) => {
    const skill = skills.get(fieldValue(row, "Skill__c"));
    const roleId = fieldValue(row, "Experience__c");
    if (!skill || !roleId) {
      return;
    }
    if (!roles.has(roleId)) {
      const related = row.Experience__r;
      roles.set(roleId, {
        id: roleId,
        name: fieldValue(related, "Name") || "Role",
        startDate: fieldValue(related, "Start_Date__c"),
        endDate: fieldValue(related, "End_Date__c"),
        isCurrent: fieldValue(related, "Is_Current_Role__c") === true
      });
    }
    if (!skill.roleIds.includes(roleId)) {
      skill.roleIds.push(roleId);
      links.push({ id: row.Id, source: skill.id, target: roleId });
    }
  });

  rowsOf(data, "Project_Skill__c").forEach((row) => {
    const skill = skills.get(fieldValue(row, "Skill__c"));
    const projectId = fieldValue(row, "Project__c");
    if (!skill || !projectId) {
      return;
    }
    if (!projects.has(projectId)) {
      projects.set(projectId, {
        id: projectId,
        name: [
          fieldValue(row.Project__r, "Name") || "Project",
          fieldValue(row.Project__r, "Preview_Probe__c")
        ]
          .filter(Boolean)
          .join(" "),
        startDate: fieldValue(row.Project__r, "Start_Date__c"),
        endDate: fieldValue(row.Project__r, "Date_Completed__c")
      });
    }
    if (!skill.projectIds.includes(projectId)) {
      skill.projectIds.push(projectId);
      links.push({ id: row.Id, source: skill.id, target: projectId });
    }
  });

  (Array.isArray(certificationLinks) ? certificationLinks : []).forEach(
    (entry) => {
      if (!entry || !entry.id || !Array.isArray(entry.skillIds)) {
        return;
      }
      entry.skillIds.forEach((skillId) => {
        const skill = skills.get(skillId);
        if (!skill || skill.certificationIds.includes(entry.id)) {
          return;
        }
        if (!certifications.has(entry.id)) {
          certifications.set(entry.id, {
            id: entry.id,
            name: entry.name || "Certification",
            isRetired: entry.isRetired === true,
            earnedYear: Number.isInteger(entry.earnedYear)
              ? entry.earnedYear
              : null
          });
        }
        skill.certificationIds.push(entry.id);
        links.push({
          id: `${entry.id}:${skill.id}`,
          source: skill.id,
          target: entry.id
        });
      });
    }
  );

  skills.forEach((skill) => {
    const used = yearsUsed(
      skill.roleIds.map((id) => roles.get(id)),
      skill.projectIds.map((id) => projects.get(id)),
      today
    );
    skill.years = used ? used.years : null;
    skill.yearsFromProjectsOnly = used ? used.projectsOnly : false;
    const certified = certifiedYearOf(skill.certificationIds, certifications);
    skill.certifiedYear = certified ? certified.year : null;
    skill.certifiedRetired = certified ? certified.isRetired : false;
    skill.evidence = evidenceOf(skill);
  });

  return { skills, roles, projects, certifications, links };
}

// ---------- label placement ----------

// The box a label covers, with y the first line's baseline.
function textBox(
  x,
  y,
  anchor,
  lines,
  charWidth,
  fontSize,
  lineHeight = LINE_HEIGHT
) {
  const width = Math.max(...lines.map((line) => line.length)) * charWidth;
  let left = x;
  if (anchor === "middle") {
    left = x - width / 2;
  } else if (anchor === "end") {
    left = x - width;
  }
  return {
    left,
    right: left + width,
    top: y - 0.75 * fontSize,
    bottom: y + (lines.length - 1) * lineHeight + 0.25 * fontSize
  };
}

function boxesOverlap(a, b) {
  return (
    a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
  );
}

// How far a point is from the nearest edge of a box, 0 inside it.
export function boxDistance(box, x, y) {
  const nearX = Math.min(Math.max(x, box.left), box.right);
  const nearY = Math.min(Math.max(y, box.top), box.bottom);
  return Math.hypot(x - nearX, y - nearY);
}

function boxHitsCircle(box, circle) {
  const nearX = Math.min(Math.max(circle.x, box.left), box.right);
  const nearY = Math.min(Math.max(circle.y, box.top), box.bottom);
  return Math.hypot(circle.x - nearX, circle.y - nearY) < circle.r;
}

// Spots round a node, nearest first: beside it on the outward side, then the other side, then
// above or below, then the four corners. Lift is how much of a second line the label moves
// up by, so a two line label stays centred beside its node and grows away from it above.
function labelSpots(entry, centre, scale = 1) {
  const { x, y, r } = entry;
  const side = r + LABEL_GAP * scale;
  const base = 4 * scale;
  const drop = 9 * scale;
  const low = 8 * scale;
  const step = FAR_STEP * scale;
  const right = { x: x + side, y: y + base, anchor: "start", lift: 0.5 };
  const left = { x: x - side, y: y + base, anchor: "end", lift: 0.5 };
  const above = { x, y: y - side - 1, anchor: "middle", lift: 1 };
  const below = { x, y: y + side + drop, anchor: "middle", lift: 0 };
  const corner = r * 0.7 + LABEL_GAP * scale;
  const corners = [
    { x: x + corner, y: y - corner, anchor: "start", lift: 1 },
    { x: x + corner, y: y + corner + low, anchor: "start", lift: 0 },
    { x: x - corner, y: y - corner, anchor: "end", lift: 1 },
    { x: x - corner, y: y + corner + low, anchor: "end", lift: 0 }
  ];
  const sideFirst = x >= centre.x ? [right, left] : [left, right];
  const verticalFirst = y >= centre.y ? [below, above] : [above, below];
  // Further out, for a node whose near spots are all taken.
  const far = [step, 2 * step].flatMap((out) => [
    { x: x + side + out, y: y + base, anchor: "start", lift: 0.5 },
    { x: x - side - out, y: y + base, anchor: "end", lift: 0.5 },
    { x, y: y - side - 1 - out, anchor: "middle", lift: 1 },
    { x, y: y + side + drop + out, anchor: "middle", lift: 0 }
  ]);
  return [...sideFirst, ...verticalFirst, ...corners, ...far];
}

// What placeLabels tries for one label, in order. A label that wraps tries every spot as two
// lines, then beside the node with the block growing down or up from the node's line, and
// last the whole text on one line, which fits a gap that is wide but not tall.
function labelCandidates(entry, centre, scale = 1) {
  const spots = labelSpots(entry, centre, scale);
  const lines = labelLines(entry.text);
  if (lines.length === 1) {
    return spots.map((spot) => ({ ...spot, lines }));
  }
  const shifted = spots.slice(0, 2).flatMap((spot) => [
    { ...spot, lift: 0, lines },
    { ...spot, lift: 1, lines }
  ]);
  return [
    ...spots.map((spot) => ({ ...spot, lines })),
    ...shifted,
    ...spots.map((spot) => ({ ...spot, lines: [entry.text] }))
  ];
}

/**
 * Places labels one at a time, in the order given, at the first spot that covers no label
 * already placed, no fixed box and no other node. When every spot covers something, the one
 * covering least wins. Pure, so the same input always gives the same placement.
 * @param {Array<object>} entries each { id, text, x, y, r, optional }. An optional entry is
 *   placed only where it covers nothing, and is left out when there is no such spot.
 * @param {Array<object>} circles every drawn node as { id, x, y, r }
 * @param {Array<object>} fixed boxes labels must not cover, such as the category labels
 * @param {object} centre the graph's centre { x, y }, so labels lean outward
 * @param {number} scale how much bigger than the base size the labels are drawn, 1 or more
 * @returns {Map<string, object>} id to { x, y, anchor, lines, box }, y the first baseline
 */
export function placeLabels(entries, circles, fixed, centre, scale = 1) {
  const placed = new Map();
  const taken = [...fixed];
  entries.forEach((entry) => {
    let best;
    let bestHits = Infinity;
    // The first spot tried, kept for a label that must be drawn when every spot is too far.
    let first;
    for (const spot of labelCandidates(entry, centre, scale)) {
      const { lines } = spot;
      const y = spot.y - spot.lift * (lines.length - 1) * LINE_HEIGHT * scale;
      const margin = entry.optional ? REST_LABEL_PAD : 0;
      const plain = textBox(
        spot.x,
        y,
        spot.anchor,
        lines,
        NODE_CHAR * scale,
        NODE_FONT * scale,
        LINE_HEIGHT * scale
      );
      if (!first) {
        first = { x: spot.x, y, anchor: spot.anchor, lines, box: plain };
      }
      // A name shown on hover may go further out, since it is gone when the pointer leaves.
      if (
        !entry.mayFloat &&
        boxDistance(plain, entry.x, entry.y) > LABEL_ATTACH * NODE_FONT * scale
      ) {
        continue;
      }
      const box = {
        left: plain.left - margin,
        right: plain.right + margin,
        top: plain.top - margin,
        bottom: plain.bottom + margin
      };
      let hits = 0;
      taken.forEach((other) => {
        if (boxesOverlap(box, other)) {
          hits++;
        }
      });
      circles.forEach((circle) => {
        if (circle.id !== entry.id && boxHitsCircle(box, circle)) {
          hits++;
        }
      });
      if (hits < bestHits) {
        best = { x: spot.x, y, anchor: spot.anchor, lines, box };
        bestHits = hits;
        if (hits === 0) {
          break;
        }
      }
    }
    if (entry.optional && bestHits > 0) {
      return;
    }
    // A label that must be drawn and found no spot near enough goes at the first spot tried.
    best = best || first;
    if (!best) {
      return;
    }
    placed.set(entry.id, best);
    taken.push(best.box);
  });
  return placed;
}

// Moves category labels apart where their boxes overlap, along the shorter way out, with a
// little air between. A label keeps its place when nothing overlaps it, so the pure layout is
// only touched where grown labels would run into each other. Changes the points in place.
export function separateCategoryLabels(points, scale = 1) {
  const air = 10 * scale;
  // Each box is held air wide on every side, so two labels end up at least air apart.
  const boxOf = (point) => {
    const box = textBox(
      point.x,
      point.y,
      "middle",
      [point.name],
      CATEGORY_CHAR * scale,
      CATEGORY_FONT * scale
    );
    return {
      left: box.left - air / 2,
      right: box.right + air / 2,
      top: box.top - air / 2,
      bottom: box.bottom + air / 2
    };
  };
  for (let pass = 0; pass < 40; pass++) {
    let moved = false;
    for (let i = 0; i < points.length; i++) {
      for (let j = i + 1; j < points.length; j++) {
        const a = boxOf(points[i]);
        const b = boxOf(points[j]);
        if (!boxesOverlap(a, b)) {
          continue;
        }
        moved = true;
        const pushX = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        const pushY = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        if (pushX <= pushY) {
          const sign = points[i].x <= points[j].x ? -1 : 1;
          points[i].x += (sign * pushX) / 2;
          points[j].x -= (sign * pushX) / 2;
        } else {
          const sign = points[i].y <= points[j].y ? -1 : 1;
          points[i].y += (sign * pushY) / 2;
          points[j].y -= (sign * pushY) / 2;
        }
      }
    }
    if (!moved) {
      break;
    }
  }
}

// ---------- visit storage ----------

function readPositions() {
  try {
    const raw = window.sessionStorage.getItem(POSITIONS_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function writePositions(size, positions) {
  try {
    if (Object.keys(positions).length) {
      window.sessionStorage.setItem(
        POSITIONS_KEY,
        JSON.stringify({ size, positions })
      );
    } else {
      window.sessionStorage.removeItem(POSITIONS_KEY);
    }
  } catch {
    // Storage can be blocked. The positions then last as long as the page.
  }
}

export default class SkillNetwork extends LightningElement {
  model;
  networkData;
  certificationLinks = [];
  isLoading = true;
  errorMessage;
  isSmall = false;
  view = VIEW_MATRIX;
  selectedSkillId;
  // Persona filter: tags by skill id, and the chosen persona ("" for All).
  personaTags = new Map();
  persona = PERSONA_ALL;
  // Tiers: the priority by skill id (only skills with a value), whether the priority query has
  // answered, and the chosen view. The page opens on Core.
  priorities = new Map();
  tiersSettled = false;
  tierChoice = DEFAULT_TIER_VIEW;
  // Which matrix sections the visitor opened or closed, by category name. A section with no entry
  // follows OPEN_SECTIONS, and an entry stays through every filter change.
  sectionOpen = {};
  // The years bars already handed to fillOnView, and the function that stops them.
  filledBars = new WeakSet();
  stopFills = [];
  // Chips fading out or in after a persona change, by skill id.
  leavingIds = new Set();
  enteringIds = new Set();
  fadeTimer;
  // Focus to move after the next render: the detail heading, or the chip it was opened from.
  pendingFocus;

  // Graph view state.
  graphLoading = false;
  graphErrorMessage;
  layout;
  hoverId;
  selectedNodeId;
  disconnected = false;

  // Pan, zoom and drag state. moved holds the dragged positions by node id, on top of
  // the computed layout. engine, panZoom and the bound markers are plain references, not drawn.
  zoomTransform = "translate(0,0) scale(1)";
  // How much bigger than the base size the graph labels are drawn, set from the box width.
  labelScale = 1;
  settledWidth = 0;
  resizeTimer;
  zoomScale = 1;
  fitScale = 1;
  moved = {};
  draggedId;
  canZoom = false;
  engine;
  panZoom;
  boundSvg;
  boundLayout;
  boundNodeKey = "";
  keyboardPanTracked = false;

  // At 767 px and narrower the card title row has no room for View source and the marker,
  // so they move to the top of the card body.
  actionsInBody = false;

  get readingHeading() {
    return READING_HEADING;
  }

  get yearsDefinition() {
    return YEARS_DEFINITION;
  }

  get ratingScale() {
    return RATING_SCALE.map((step) => ({
      key: `scale-${step.value}`,
      value: step.value,
      text: step.text
    }));
  }

  get actionsInHeader() {
    return !this.actionsInBody;
  }

  watchActionsPlacement() {
    this.stopActionsWatch = watchMedia(ACTIONS_IN_BODY_QUERY, (matches) => {
      this.actionsInBody = matches;
    });
  }

  stopActionsPlacement() {
    if (this.stopActionsWatch) {
      this.stopActionsWatch();
      this.stopActionsWatch = undefined;
    }
  }

  connectedCallback() {
    this.disconnected = false;
    window.addEventListener("resize", this.handleWindowResize);
    this.watchActionsPlacement();
    this.isSmall = FORM_FACTOR === "Small" || this.isNarrowViewport();
    if (this.isSmall) {
      this.view = VIEW_MATRIX;
    }
  }

  disconnectedCallback() {
    this.disconnected = true;
    window.removeEventListener("resize", this.handleWindowResize);
    clearTimeout(this.resizeTimer);
    this.stopActionsPlacement();
    this.stopFills.forEach((stop) => stop());
    this.stopFills = [];
    this.unbindGraph();
    if (this.fadeTimer) {
      clearTimeout(this.fadeTimer);
      this.fadeTimer = undefined;
    }
  }

  renderedCallback() {
    this.watchYearsBars();
    this.bindGraphInteractions();
    this.applyPendingFocus();
  }

  // Each years bar grows once, when it first comes into view. A bar in a closed section waits
  // until the section opens and the bar scrolls into view.
  watchYearsBars() {
    const fresh = [...this.template.querySelectorAll(".chip-fill")].filter(
      (bar) => !this.filledBars.has(bar)
    );
    if (!fresh.length) {
      return;
    }
    fresh.forEach((bar) => this.filledBars.add(bar));
    this.stopFills.push(fillOnView(fresh));
  }

  isNarrowViewport() {
    return (
      typeof window.matchMedia === "function" &&
      window.matchMedia(NARROW_VIEWPORT_QUERY).matches
    );
  }

  @wire(graphql, { query: SKILL_NETWORK_QUERY })
  wiredNetwork({ data, errors }) {
    if (errors && errors.length) {
      this.isLoading = false;
      this.errorMessage =
        errors
          .map((error) => error && error.message)
          .filter(Boolean)
          .join(" ") || ERROR_TITLE;
      return;
    }
    if (!data) {
      return;
    }
    this.networkData = data;
    this.errorMessage = undefined;
    // The skills wait for the tier query, so the page never shows every skill and then narrows.
    this.isLoading = !this.tiersSettled;
    this.refreshModel();
  }

  // The priorities. A failed read leaves the tiers off, so every skill shows as before.
  @wire(graphql, { query: SKILL_TIERS_QUERY })
  wiredTiers({ data, errors }) {
    const failed = Boolean(errors && errors.length);
    if (!data && !failed) {
      return;
    }
    const priorities = new Map();
    if (data && !failed) {
      rowsOf(data, "Skill__c").forEach((row) => {
        const value = fieldValue(row, "Selection_Priority__c");
        if (value !== null && value !== undefined && value !== "") {
          priorities.set(row.Id, value);
        }
      });
    }
    this.priorities = priorities;
    this.tiersSettled = true;
    if (this.networkData && !this.errorMessage) {
      this.isLoading = false;
    }
  }

  // The certification evidence. A failed read leaves the graph with roles and projects only.
  @wire(getCertificationLinks)
  wiredCertifications({ data, error }) {
    if (error) {
      this.certificationLinks = [];
    } else if (data) {
      this.certificationLinks = data;
    } else {
      return;
    }
    this.refreshModel();
  }

  // New data means new positions. An open graph lays itself out again, keeping the dragged
  // positions of nodes that are still there.
  refreshModel() {
    if (!this.networkData) {
      return;
    }
    this.model = buildModel(
      this.networkData,
      this.certificationLinks,
      todayUtc()
    );
    this.layout = undefined;
    if (this.isGraph) {
      this.openGraph();
    }
  }

  @wire(graphql, { query: SKILL_PERSONAS_QUERY })
  wiredPersonas({ data, errors }) {
    const tags = new Map();
    if (data && !(errors && errors.length)) {
      rowsOf(data, "Skill__c").forEach((row) => {
        const value = fieldValue(row, "Persona_Tag__c");
        if (typeof value === "string" && value) {
          tags.set(row.Id, value.split(";").filter(Boolean));
        }
      });
    }
    this.personaTags = tags;
    if (!tags.size) {
      this.persona = PERSONA_ALL;
    }
  }

  // ---------- state ----------

  get hasError() {
    return !this.isLoading && Boolean(this.errorMessage);
  }

  // The reason under the error title, left out when it is only the title's own sentence again.
  get errorDetail() {
    const message = (this.errorMessage || "").trim();
    return message.toLowerCase() === ERROR_TITLE.toLowerCase() ? "" : message;
  }

  get hasErrorDetail() {
    return this.errorDetail !== "";
  }

  get errorTitle() {
    return ERROR_TITLE;
  }

  get hasSkills() {
    return Boolean(this.model) && this.model.skills.size > 0;
  }

  get isEmpty() {
    return !this.isLoading && !this.errorMessage && !this.hasSkills;
  }

  get showSwitch() {
    return !this.isSmall;
  }

  // Where the Graph switch is hidden, one line says why.
  get showSmallNote() {
    return this.isSmall;
  }

  get isMatrix() {
    return !this.isGraph;
  }

  get isGraph() {
    return this.view === VIEW_GRAPH && !this.isSmall;
  }

  get matrixPressed() {
    return String(this.isMatrix);
  }

  get graphPressed() {
    return String(this.isGraph);
  }

  // ---------- persona filter ----------

  get showPersonaFilter() {
    return this.hasSkills && this.personaTags.size > 0;
  }

  get personaFilterActive() {
    return this.showPersonaFilter && this.persona !== PERSONA_ALL;
  }

  get personaButtons() {
    return [{ label: "All", value: PERSONA_ALL }, ...PERSONA_OPTIONS].map(
      (option) => {
        const on = option.value === this.persona;
        return {
          key: option.value || "all",
          label: option.label,
          value: option.value,
          pressed: String(on),
          className: "nc-toggle persona-button"
        };
      }
    );
  }

  // ---------- tiers ----------

  // The tiers apply once at least one skill carries a priority, like the persona filter.
  get tiersActive() {
    return this.hasSkills && this.priorities.size > 0;
  }

  get showTierFilter() {
    return this.tiersActive;
  }

  tierOfSkill(skill) {
    return tierOf(this.priorities.get(skill.id), linkCountOf(skill));
  }

  matchesTier(skill) {
    return (
      !this.tiersActive || isInView(this.tierOfSkill(skill), this.tierChoice)
    );
  }

  // One button per view, narrowest first, styled and announced like the persona filter.
  get tierButtons() {
    return TIER_VIEWS.map((view) => {
      const on = view.value === this.tierChoice;
      return {
        key: view.value,
        label: view.label,
        value: view.value,
        pressed: String(on),
        className: "nc-toggle persona-button"
      };
    });
  }

  handleTierClick(event) {
    const value = tierView(event.currentTarget.dataset.value).value;
    if (value === this.tierChoice) {
      return;
    }
    this.changeFilter(() => {
      this.tierChoice = value;
    });
  }

  // A skill shows when it passes the persona filter and the tier choice.
  isSkillShown(skill) {
    return this.matchesPersona(skill) && this.matchesTier(skill);
  }

  get filterActive() {
    return this.personaFilterActive || this.tiersActive;
  }

  matchesPersona(skill) {
    if (!this.personaFilterActive) {
      return true;
    }
    const tags = this.personaTags.get(skill.id);
    return Boolean(tags) && tags.includes(this.persona);
  }

  shownSkillIds() {
    return new Set(
      this.model
        ? [...this.model.skills.values()]
            .filter((skill) => this.isSkillShown(skill))
            .map((skill) => skill.id)
        : []
    );
  }

  get showFilterSummary() {
    return this.showPersonaFilter || this.showTierFilter;
  }

  // "Showing 8 of 30 skills in Core for Platform Architect." The tier is named until the view
  // is Full toolkit, and the persona while one is chosen.
  get personaSummary() {
    if (!this.filterActive) {
      return "";
    }
    const total = this.model.skills.size;
    const shown = [...this.model.skills.values()].filter((skill) =>
      this.isSkillShown(skill)
    ).length;
    const word = total === 1 ? "skill" : "skills";
    return `Showing ${shown} of ${total} ${word}${this.tierPhrase}${this.personaPhrase}.`;
  }

  get tierPhrase() {
    const view = tierView(this.tierChoice);
    return this.tiersActive && view.value !== "full" ? ` in ${view.label}` : "";
  }

  get personaPhrase() {
    if (!this.personaFilterActive) {
      return "";
    }
    const option = PERSONA_OPTIONS.find((item) => item.value === this.persona);
    return ` for ${option.label}`;
  }

  // The line when the filters leave no skill: the persona's own line when no skill has its
  // tag, else the tier's line, which names the way to every skill.
  get emptyText() {
    if (!this.model) {
      return "";
    }
    const tagged = [...this.model.skills.values()].some((skill) =>
      this.matchesPersona(skill)
    );
    if (this.personaFilterActive && !tagged) {
      return "No skill is tagged for this persona yet.";
    }
    return `No skill shows${this.tierPhrase}${this.personaPhrase} yet. Choose Full toolkit to see every skill.`;
  }

  handlePersonaClick(event) {
    const value = event.currentTarget.dataset.value || PERSONA_ALL;
    if (value === this.persona) {
      return;
    }
    this.changeFilter(() => {
      this.persona = value;
    });
    trackEvent(EVENTS.SKILLS_PERSONA_FILTERED, { persona: value || "All" });
  }

  // Applies a persona or tier change. The chips fade, and a selection, hover or graph node the
  // new filters hide is cleared.
  changeFilter(apply) {
    const before = this.shownSkillIds();
    apply();
    this.startChipFade(before, this.shownSkillIds());
    const selected =
      this.model && this.selectedSkillId
        ? this.model.skills.get(this.selectedSkillId)
        : undefined;
    if (selected && !this.isSkillShown(selected)) {
      this.selectedSkillId = undefined;
    }
    // A graph node the persona hides can be neither selected nor hovered.
    if (this.selectedNodeId && !this.isNodeShown(this.selectedNodeId)) {
      this.selectedNodeId = undefined;
    }
    if (this.hoverId && !this.isNodeShown(this.hoverId)) {
      this.hoverId = undefined;
    }
  }

  // The chips that drop out stay a moment, fading, and the new ones fade in. Under reduced
  // motion the matrix changes at once.
  startChipFade(before, after) {
    if (this.fadeTimer) {
      clearTimeout(this.fadeTimer);
      this.fadeTimer = undefined;
    }
    if (isReduced() || !this.isMatrix) {
      this.leavingIds = new Set();
      this.enteringIds = new Set();
      return;
    }
    this.leavingIds = new Set([...before].filter((id) => !after.has(id)));
    this.enteringIds = new Set([...after].filter((id) => !before.has(id)));
    if (!this.leavingIds.size && !this.enteringIds.size) {
      return;
    }
    // A timer is the only way to end the fade, because jsdom and some browsers never send
    // animationend for a chip that is removed or hidden.

    this.fadeTimer = setTimeout(() => {
      this.fadeTimer = undefined;
      this.leavingIds = new Set();
      this.enteringIds = new Set();
    }, CHIP_FADE_MS);
  }

  // ---------- matrix ----------

  // The matrix rows under the persona filter. Categories left with no skill are left out,
  // except while their chips fade out.
  get matrixRows() {
    const selection = this.selection;
    return this.categoryRows
      .map((row) => {
        const chips = row.chips
          .filter(
            (chip) =>
              this.isSkillShown(this.model.skills.get(chip.id)) ||
              this.leavingIds.has(chip.id)
          )
          .map((chip) => {
            const leaving = this.leavingIds.has(chip.id);
            const entering = this.enteringIds.has(chip.id);
            let itemClass = "chip-item";
            if (leaving) {
              itemClass = "chip-item is-leaving";
            } else if (entering) {
              itemClass = "chip-item is-entering";
            }
            return { ...chip, isLeaving: leaving, itemClass };
          });
        const showSelection =
          Boolean(selection) &&
          chips.some((chip) => chip.id === this.selectedSkillId);
        return {
          ...row,
          chips,
          showSelection,
          count: chips.filter((chip) => !chip.isLeaving).length,
          isOpen: this.isSectionOpen(row.name) || showSelection,
          leavingOnly: chips.every((chip) => chip.isLeaving)
        };
      })
      .filter((row) => row.chips.length > 0)
      .map((row) => ({
        ...row,
        rowClass: row.leavingOnly ? "matrix-row is-leaving" : "matrix-row"
      }));
  }

  // A section is open when the visitor opened it, or when they have not chosen and it is one of
  // the sections that start open.
  isSectionOpen(name) {
    return Object.prototype.hasOwnProperty.call(this.sectionOpen, name)
      ? this.sectionOpen[name]
      : OPEN_SECTIONS.includes(name.toLowerCase());
  }

  get showSectionControls() {
    return this.isMatrix && this.hasSkills && !this.matrixIsEmpty;
  }

  // The toggle event fires for a click, a key, find in page and the attribute changing from the
  // template, so the stored state is only written when it differs.
  handleSectionToggle(event) {
    const name = event.currentTarget.dataset.category;
    const open = event.currentTarget.open;
    if (name && this.isSectionOpen(name) !== open) {
      this.sectionOpen = { ...this.sectionOpen, [name]: open };
    }
  }

  setAllSections(open) {
    const next = {};
    this.categoryRows.forEach((row) => {
      next[row.name] = open;
    });
    this.sectionOpen = next;
    if (!open && this.selectedSkillId) {
      this.selectedSkillId = undefined;
    }
  }

  handleExpandAll() {
    this.setAllSections(true);
  }

  handleCollapseAll() {
    this.setAllSections(false);
  }

  // The column labels and the line about opening a row show whenever the matrix has a row.
  get showMatrixHead() {
    return !this.matrixIsEmpty && this.matrixRows.length > 0;
  }

  get matrixIsEmpty() {
    return (
      this.filterActive &&
      !this.categoryRows.some((row) =>
        row.chips.some((chip) =>
          this.isSkillShown(this.model.skills.get(chip.id))
        )
      )
    );
  }

  // The graph under the same rule: true when the persona leaves no skill to draw.
  get graphIsEmpty() {
    return (
      this.filterActive &&
      Boolean(this.model) &&
      ![...this.model.skills.values()].some((skill) => this.isSkillShown(skill))
    );
  }

  // A skill shows when it passes the filters. A role, project or certification shows while at
  // least one of its skills shows, so the graph never draws one with nothing linked to it.
  isNodeShown(id) {
    const skill = this.model && this.model.skills.get(id);
    if (skill) {
      return this.isSkillShown(skill);
    }
    if (!this.model || !this.filterActive) {
      return true;
    }
    const linked = this.linkedSkillIds().get(id);
    return (
      Boolean(linked) &&
      linked.some((skillId) => this.isSkillShownById(skillId))
    );
  }

  isSkillShownById(id) {
    const skill = this.model.skills.get(id);
    return Boolean(skill) && this.isSkillShown(skill);
  }

  // The skills behind each role, project and certification, built once per model.
  linkedSkillIds() {
    if (this._linkedFor !== this.model) {
      const map = new Map();
      this.model.links.forEach((link) => {
        if (!map.has(link.target)) {
          map.set(link.target, []);
        }
        map.get(link.target).push(link.source);
      });
      this._linked = map;
      this._linkedFor = this.model;
    }
    return this._linked;
  }

  // The roles, projects and certifications the filters leave with no skill, by kind.
  hiddenWorkNodes() {
    if (!this.model || !this.filterActive) {
      return [];
    }
    const kinds = [
      ["role", this.model.roles],
      ["project", this.model.projects],
      ["certification", this.model.certifications]
    ];
    return kinds.flatMap(([kind, items]) =>
      [...items.values()]
        .filter((item) => !this.isNodeShown(item.id))
        .map((item) => ({ id: item.id, kind }))
    );
  }

  // The narrowest wider tier view that shows every hidden role, project and certification
  // under the current persona, or null when no tier view would.
  get revealView() {
    const hidden = this.hiddenWorkNodes();
    if (!hidden.length || !this.tiersActive) {
      return null;
    }
    const current = tierView(this.tierChoice);
    const linked = this.linkedSkillIds();
    const wider = TIER_VIEWS.filter((view) => view.rank > current.rank);
    return (
      wider.find((view) =>
        hidden.every((node) =>
          (linked.get(node.id) || []).some((skillId) => {
            const skill = this.model.skills.get(skillId);
            return (
              Boolean(skill) &&
              this.matchesPersona(skill) &&
              isInView(this.tierOfSkill(skill), view.value)
            );
          })
        )
      ) || null
    );
  }

  // "2 roles and 1 certification have no skills in Core, so the graph leaves them out."
  get hiddenNote() {
    const hidden = this.hiddenWorkNodes();
    if (!hidden.length) {
      return "";
    }
    const words = [
      ["role", "roles"],
      ["project", "projects"],
      ["certification", "certifications"]
    ]
      .map(([kind, plural]) => {
        const count = hidden.filter((node) => node.kind === kind).length;
        return count ? `${count} ${count === 1 ? kind : plural}` : "";
      })
      .filter(Boolean);
    const list =
      words.length > 1
        ? `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`
        : words[0];
    const verb = hidden.length === 1 ? "has" : "have";
    const pronoun = hidden.length === 1 ? "it" : "them";
    return `${list} ${verb} no skills${this.tierPhrase}${this.personaPhrase}, so the graph leaves ${pronoun} out.`;
  }

  get showHiddenNote() {
    return this.showGraphCanvas && Boolean(this.hiddenNote);
  }

  get revealLabel() {
    const view = this.revealView;
    return view ? `Show ${view.label}` : "";
  }

  handleRevealClick() {
    const view = this.revealView;
    if (!view) {
      return;
    }
    this.changeFilter(() => {
      this.tierChoice = view.value;
    });
  }

  get categoryRows() {
    if (!this.model) {
      return [];
    }
    const groups = new Map();
    this.model.skills.forEach((skill) => {
      if (!groups.has(skill.category)) {
        groups.set(skill.category, {
          name: skill.category,
          order: skill.categoryOrder,
          skills: []
        });
      }
      const group = groups.get(skill.category);
      group.order = Math.min(group.order, skill.categoryOrder);
      group.skills.push(skill);
    });
    return [...groups.values()]
      .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name))
      .map((group, index) => ({
        key: group.name,
        name: group.name,
        headingId: `skill-category-${index}`,
        selectionTitleId: `skill-selection-${index}`,
        chips: [...group.skills]
          .sort((a, b) => b.proficiency - a.proficiency || byName(a, b))
          .map((skill) => this.chipFor(skill))
      }));
  }

  /**
   * A skill's years as a share of the most years any skill has, from 0 to 1, as text.
   * @param {number|null} years the skill's years
   * @returns {string} the share with three decimals
   */
  yearsShare(years) {
    const most = this.model
      ? Math.max(
          0,
          ...[...this.model.skills.values()].map((skill) => skill.years || 0)
        )
      : 0;
    if (!(most > 0) || !(years > 0)) {
      return "0.000";
    }
    return Math.min(1, years / most).toFixed(3);
  }

  chipFor(skill) {
    const selected = skill.id === this.selectedSkillId;
    const years = yearsLabel(skill.years);
    return {
      id: skill.id,
      name: skill.name,
      dots: [1, 2, 3, 4, 5].map((n) => ({
        key: `dot-${n}`,
        className: n <= skill.proficiency ? "dot dot-on" : "dot"
      })),
      years,
      hasYears: Boolean(years),
      // Years that come only from projects carry a marker, so they never read as job experience.
      projectYears: Boolean(years) && skill.yearsFromProjectsOnly === true,
      // The years drawn as a short bar against the longest any skill has, beside the figure.
      trackStyle: years ? `--s: ${this.yearsShare(skill.years)}` : null,
      evidence: evidenceWithClasses(skill),
      hasEvidence: evidenceParts(skill).length > 0,
      // On a phone the years and the evidence share one line, so a project item that only
      // repeats the "project" marker is dropped there. A lone one also drops the marker's dot.
      metaClass: lonePhoneDuplicate(skill)
        ? "chip-meta chip-meta-lone"
        : "chip-meta",
      pressed: String(selected),
      // No aria-label, so the name is computed from the content: the shown skill name, then this
      // wording in visually hidden text. The shown abbreviations are hidden from readers.
      spoken: [
        `proficiency ${skill.proficiency} of 5`,
        yearsSpoken(skill.years, skill.yearsFromProjectsOnly),
        evidenceSpoken(skill)
      ]
        .filter(Boolean)
        .join(", "),
      className: "nc-toggle chip"
    };
  }

  get selection() {
    const skill =
      this.model && this.selectedSkillId
        ? this.model.skills.get(this.selectedSkillId)
        : undefined;
    if (!skill) {
      return undefined;
    }
    const roles = skill.roleIds
      .map((id) => this.model.roles.get(id))
      .sort(byName)
      .map((role) => ({ id: role.id, name: role.name }));
    const projects = skill.projectIds
      .map((id) => this.model.projects.get(id))
      .sort(byName)
      .map((project) => ({ id: project.id, name: project.name }));
    const certifications = skill.certificationIds
      .map((id) => this.model.certifications.get(id))
      .sort(byName)
      .map((certification) => ({
        id: certification.id,
        name: certificationText(certification)
      }));
    const years = yearsLabel(skill.years);
    return {
      name: skill.name,
      summary: summaryOf(skill, years),
      evidence: evidenceSentence(skill, this.model.certifications),
      roles,
      projects,
      certifications,
      hasRoles: roles.length > 0,
      hasProjects: projects.length > 0,
      hasCertifications: certifications.length > 0,
      isUnused: skill.evidence === 0
    };
  }

  handleChipClick(event) {
    const id = event.currentTarget.dataset.id;
    const opening = this.selectedSkillId !== id;
    this.selectSkill(id);
    if (opening && this.selectedSkillId === id) {
      this.pendingFocus = { kind: "detail" };
    }
  }

  handleClearSelection() {
    const id = this.selectedSkillId;
    this.selectedSkillId = undefined;
    if (id) {
      this.pendingFocus = { kind: "chip", id };
    }
  }

  // Moves focus once, after the render that drew its target. The detail heading also scrolls
  // into view if it is not on screen, smoothly unless motion is reduced.
  applyPendingFocus() {
    const pending = this.pendingFocus;
    if (!pending) {
      return;
    }
    this.pendingFocus = undefined;
    const target =
      pending.kind === "detail"
        ? this.template.querySelector(".selection-title")
        : this.template.querySelector(`button.chip[data-id="${pending.id}"]`);
    if (!target) {
      return;
    }
    if (pending.kind === "detail") {
      const panel = this.template.querySelector(".selection-panel");
      if (panel && typeof panel.scrollIntoView === "function") {
        panel.scrollIntoView({
          block: "nearest",
          behavior: isReduced() ? "auto" : "smooth"
        });
      }
    }
    target.focus({ preventScroll: true });
  }

  selectSkill(id) {
    if (this.selectedSkillId === id) {
      this.selectedSkillId = undefined;
      return;
    }
    const skill = this.model && this.model.skills.get(id);
    if (!skill) {
      return;
    }
    this.selectedSkillId = id;
    const open = this.model.skills.get(id).category;
    if (!this.isSectionOpen(open)) {
      this.sectionOpen = { ...this.sectionOpen, [open]: true };
    }
    trackEvent(EVENTS.SKILL_SELECTED, {
      skill: skill.name,
      years: skill.years === null ? null : Number(skill.years.toFixed(1))
    });
  }

  // ---------- view switch ----------

  handleViewClick(event) {
    const view =
      event.currentTarget.dataset.view === VIEW_GRAPH
        ? VIEW_GRAPH
        : VIEW_MATRIX;
    if (view === this.view || (view === VIEW_GRAPH && this.isSmall)) {
      return;
    }
    this.view = view;
    trackEvent(EVENTS.SKILLS_VIEW_CHANGED, { view });
    if (view === VIEW_MATRIX) {
      // The graph's SVG leaves the page, so it opens fitted next time. Dragged nodes stay.
      this.unbindGraph();
    }
    if (view === VIEW_GRAPH) {
      this.openGraph();
    }
  }

  // Loads the engine the first time the graph opens and lays the graph out once per data set.
  // Never runs on a phone or a narrow viewport.
  openGraph() {
    if (this.isSmall || this.layout || this.graphLoading || !this.hasSkills) {
      if (this.layout) {
        this.settleLabelScale();
        this.applyFit(this.fitFor(true));
      }
      return Promise.resolve();
    }
    this.graphLoading = true;
    this.graphErrorMessage = undefined;
    return loadGraphEngine(this)
      .then((d3) => {
        if (!this.disconnected) {
          this.engine = d3;
          this.layout = this.computeLayout(d3);
          this.settleLabelScale();
          if (this.labelScale > 1) {
            // Grown labels need a roomier layout, so it runs once more with their size.
            this.layout = this.computeLayout(d3, this.labelScale);
            this.settleLabelScale();
          }
          this.moved = this.restoreMoved();
          this.applyFit(this.fitFor(true));
        }
      })
      .catch((error) => {
        const reason = error && error.message ? ` ${error.message}` : "";
        this.graphErrorMessage = `The graph could not load. The matrix still shows every skill.${reason}`;
      })
      .finally(() => {
        this.graphLoading = false;
      });
  }

  get showGraphCanvas() {
    return Boolean(this.layout) && !this.graphLoading;
  }

  graphNodes() {
    const { skills, roles, projects, certifications } = this.model;
    const nodes = [];
    skills.forEach((skill) =>
      nodes.push({
        id: skill.id,
        kind: "skill",
        name: skill.name,
        group: `category:${skill.category}`,
        radius: 6 + skill.proficiency
      })
    );
    roles.forEach((role) =>
      nodes.push({
        id: role.id,
        kind: "role",
        name: role.name,
        group: `work:${role.id}`,
        radius: WORK_RADIUS
      })
    );
    projects.forEach((project) =>
      nodes.push({
        id: project.id,
        kind: "project",
        name: project.name,
        group: `work:${project.id}`,
        radius: WORK_RADIUS
      })
    );
    certifications.forEach((certification) =>
      nodes.push({
        id: certification.id,
        kind: "certification",
        name: certification.name,
        isRetired: certification.isRetired,
        group: `work:${certification.id}`,
        radius: WORK_RADIUS
      })
    );
    return nodes;
  }

  // Ring sizes from the node counts: the categories on the inner ring, then roles, projects
  // and certifications, each kind an arc of its own, on the outer ring. The first pass sizes
  // the skill cluster from the skill count, so the box has room for it at any count.
  graphGeometry(categoryCount) {
    const outerCount =
      this.model.roles.size +
      this.model.projects.size +
      this.model.certifications.size;
    const skillReach = Math.sqrt(
      (this.model.skills.size * SKILL_AREA) / Math.PI
    );
    const categoryRadius = Math.max(
      CATEGORY_RING_MIN,
      (categoryCount * CATEGORY_ARC) / (2 * Math.PI),
      skillReach * 0.6
    );
    const outerRadius = Math.max(
      categoryRadius + CLUSTER_ROOM,
      (outerCount * OUTER_ARC) / (2 * Math.PI),
      skillReach + RING_GAP
    );
    return this.geometryOf(categoryRadius, outerRadius);
  }

  geometryOf(categoryRadius, outerRadius) {
    const size = Math.round(2 * (outerRadius + BOX_MARGIN));
    return { categoryRadius, outerRadius, size };
  }

  graphAnchors(categoryNames, geometry) {
    const centre = geometry.size / 2;
    const anchors = {};
    const onRing = (keys, radius) =>
      keys.forEach((key, index) => {
        const angle = (2 * Math.PI * index) / keys.length - Math.PI / 2;
        anchors[key] = {
          x: centre + radius * Math.cos(angle),
          y: centre + radius * Math.sin(angle)
        };
      });
    onRing(
      categoryNames.map((name) => `category:${name}`),
      geometry.categoryRadius
    );
    // Roles, projects and certifications on the outer ring, each kind in an arc of its own with
    // one empty slot between the arcs, so the kinds read as three groups.
    const kinds = [
      [...this.model.roles.values()].sort(byName),
      [...this.model.projects.values()].sort(byName),
      [...this.model.certifications.values()].sort(byName)
    ].filter((items) => items.length > 0);
    const slots = kinds.reduce((total, items) => total + items.length + 1, 0);
    let slot = 0;
    kinds.forEach((items) => {
      items.forEach((item) => {
        const angle = (2 * Math.PI * slot) / slots - Math.PI / 2;
        anchors[`work:${item.id}`] = {
          x: centre + geometry.outerRadius * Math.cos(angle),
          y: centre + geometry.outerRadius * Math.sin(angle)
        };
        slot++;
      });
      slot++;
    });
    return anchors;
  }

  // labelScale makes the unseen label nodes as big as the grown category labels, so the skills
  // settle round them and two category names do not run into each other.
  computeLayout(d3, labelScale = 1) {
    const categoryNames = this.categoryRows.map((row) => row.name);
    const geometry = this.graphGeometry(categoryNames.length);
    const anchors = this.graphAnchors(categoryNames, geometry);
    const labelNodes = categoryNames.map((name) => ({
      id: `category:${name}`,
      kind: "category",
      name,
      group: `category:${name}`,
      radius: name.length * CATEGORY_RADIUS_PER_CHAR * labelScale
    }));
    const result = layoutGraph(
      d3,
      [...this.graphNodes(), ...labelNodes],
      this.model.links,
      {
        width: geometry.size,
        height: geometry.size,
        anchors,
        // Category labels hold their anchor and the outer nodes their place on the ring.
        // Skills gather by category.
        anchorStrength: (node) => (node.kind === "skill" ? 0.15 : 1),
        linkDistance: 80,
        linkStrength: 0.01,
        charge: -130,
        padding: 18
      }
    );
    // The skills have settled. The ring now goes RING_GAP outside the skill furthest from the
    // centre, never closer than the node count asks for, and the box is cut to fit it, so the
    // ring of roles, projects and certifications holds the same gap round the skills whatever
    // their count. Everything moves with the box centre.
    const centre = geometry.size / 2;
    const reach = result.nodes
      .filter((node) => node.kind === "skill")
      .reduce(
        (furthest, node) =>
          Math.max(
            furthest,
            Math.hypot(node.x - centre, node.y - centre) +
              node.radius +
              SKILL_EVIDENCE_ROOM
          ),
        0
      );
    const outerCount =
      this.model.roles.size +
      this.model.projects.size +
      this.model.certifications.size;
    const finalGeometry = this.geometryOf(
      geometry.categoryRadius,
      Math.max((outerCount * OUTER_ARC) / (2 * Math.PI), reach + RING_GAP)
    );
    const shift = (finalGeometry.size - geometry.size) / 2;
    const finalAnchors = this.graphAnchors(categoryNames, finalGeometry);
    // The outer nodes sit exactly on their slot of the ring.
    result.nodes.forEach((node) => {
      const anchor = finalAnchors[`work:${node.id}`];
      if (anchor) {
        node.x = anchor.x;
        node.y = anchor.y;
      } else {
        node.x += shift;
        node.y += shift;
      }
    });
    const placed = new Map(result.nodes.map((node) => [node.id, node]));
    result.edges.forEach((edge) => {
      const from = placed.get(edge.source);
      const to = placed.get(edge.target);
      if (from && to) {
        Object.assign(edge, { x1: from.x, y1: from.y, x2: to.x, y2: to.y });
      }
    });
    const categories = result.nodes
      .filter((node) => node.kind === "category")
      .map((node) => ({
        key: node.name,
        name: node.name,
        x: node.x,
        y: node.y
      }));
    separateCategoryLabels(categories, labelScale);
    const nodes = result.nodes.filter((node) => node.kind !== "category");
    return {
      nodes,
      edges: result.edges,
      categories,
      size: finalGeometry.size
    };
  }

  // The saved positions of this visit, for nodes the layout still has, inside its box. A
  // saved set from a box of another size, or for ids no longer drawn, is dropped.
  restoreMoved() {
    const size = this.layout.size;
    const saved = readPositions();
    const merged = {
      ...(saved && saved.size === size && saved.positions
        ? saved.positions
        : {}),
      ...(this.movedSize === size ? this.moved : {})
    };
    const kept = {};
    this.layout.nodes.forEach((node) => {
      const point = merged[node.id];
      if (point && Number.isFinite(point.x) && Number.isFinite(point.y)) {
        kept[node.id] = this.clampToBox(node, point.x, point.y);
      }
    });
    this.movedSize = size;
    return kept;
  }

  clampToBox(node, x, y) {
    const r = node.radius || 0;
    const size = this.layout.size;
    return {
      x: Math.min(Math.max(x, r), size - r),
      y: Math.min(Math.max(y, r), size - r)
    };
  }

  get activeId() {
    return this.hoverId || this.selectedNodeId;
  }

  positionedNodes() {
    return this.layout.nodes
      .filter((placed) => this.isNodeShown(placed.id))
      .map((placed) => this.withMoved(placed));
  }

  // A placed node at its dragged position, when it has one.
  withMoved(placed) {
    const point = this.moved[placed.id];
    return point ? { ...placed, ...point } : placed;
  }

  // The category labels as boxes, for the persona's categories.
  shownCategories(nodes) {
    if (!this.filterActive) {
      return this.layout.categories;
    }
    const names = new Set(
      nodes
        .filter((node) => node.kind === "skill")
        .map((node) => this.model.skills.get(node.id).category)
    );
    return this.layout.categories.filter((category) =>
      names.has(category.name)
    );
  }

  evidenceOfNode(node) {
    return node.kind === "skill" ? this.model.skills.get(node.id).evidence : 0;
  }

  reachOf(node) {
    const ring = EVIDENCE_RING_WIDTH[this.evidenceOfNode(node)];
    return ring ? node.radius + EVIDENCE_RING_GAP + ring : node.radius;
  }

  // Evidence first, then proficiency, as one number for sorting.
  skillRank(node) {
    const skill = this.model.skills.get(node.id);
    return skill ? skill.evidence * 10 + skill.proficiency : 0;
  }

  // Labels shown at rest: every role, project and certification, and each skill that has a
  // clear spot. A skill without one is named on hover.
  labelPlan(nodes, categories, extraIds) {
    const centre = { x: this.layout.size / 2, y: this.layout.size / 2 };
    const circles = nodes.map((node) => ({
      id: node.id,
      x: node.x,
      y: node.y,
      r: this.reachOf(node)
    }));
    const fixed = categories.map((category) =>
      textBox(
        category.x,
        category.y,
        "middle",
        [category.name],
        CATEGORY_CHAR * this.labelScale,
        CATEGORY_FONT * this.labelScale
      )
    );
    const byId = new Map(nodes.map((node) => [node.id, node]));
    const entryOf = (node) => ({
      id: node.id,
      text: labelOf(node),
      x: node.x,
      y: node.y,
      r: this.reachOf(node)
    });
    const rest = nodes.filter((node) => node.kind !== "skill").map(entryOf);
    const extra = extraIds
      .map((id) => byId.get(id))
      .filter((node) => node && node.kind === "skill")
      .map((node) => ({ ...entryOf(node), mayFloat: true }));
    // Skill names at rest go last and only where they cover nothing, the best evidenced and
    // highest rated first, so a crowded cluster drops its quietest names and not its best.
    const named = new Set(extraIds);
    const atRest = nodes
      .filter((node) => node.kind === "skill" && !named.has(node.id))
      .sort((a, b) => this.skillRank(b) - this.skillRank(a) || byName(a, b))
      .map((node) => ({ ...entryOf(node), optional: true }));
    return {
      placements: placeLabels(
        [...rest, ...extra, ...atRest],
        circles,
        fixed,
        centre,
        this.labelScale
      ),
      circles,
      fixed
    };
  }

  // The label scale that keeps the labels at least LABEL_MIN_PX tall on screen. The graph is
  // fitted into a box of one shape, so a narrow page shrinks everything. Growing the labels
  // makes the fit shrink a little more, so the scale is settled in a few steps. A box with no
  // width yet keeps the base size.
  settleLabelScale() {
    const view = this.template.querySelector(".graph-view");
    const width = view ? view.getBoundingClientRect().width : 0;
    this.settledWidth = Math.round(width);
    this.labelScale = 1;
    if (!(width > 0)) {
      return;
    }
    let scale = 1;
    for (let step = 0; step < 6; step++) {
      this.labelScale = scale;
      this.spreadCategories();
      const onScreen =
        (NODE_FONT * scale * this.fitFor(true).k * width) / VIEW_WIDTH;
      const next = Math.min(
        Math.max((scale * LABEL_MIN_PX) / onScreen, 1),
        LABEL_SCALE_MAX
      );
      if (Math.abs(next - scale) < 0.01) {
        break;
      }
      scale = next;
    }
    this.labelScale = Math.round(scale * 100) / 100;
    this.spreadCategories();
  }

  // Keeps the category labels clear of each other at the size they are drawn now.
  spreadCategories() {
    if (this.layout) {
      separateCategoryLabels(this.layout.categories, this.labelScale);
    }
  }

  // After the window is resized, the graph box has another width, so the labels are sized and
  // placed again for it. Waits for the resizing to stop.
  handleWindowResize = () => {
    clearTimeout(this.resizeTimer);
    this.resizeTimer = setTimeout(() => this.resettleLabels(), RESIZE_MS);
  };

  resettleLabels() {
    const view = this.template.querySelector(".graph-view");
    const width = view ? Math.round(view.getBoundingClientRect().width) : 0;
    if (!this.layout || !width || width === this.settledWidth) {
      return;
    }
    this.settleLabelScale();
    // A new layout object makes the pan and zoom bind again to the new fit.
    this.layout = { ...this.layout };
    this.applyFit(this.fitFor(true));
  }

  // The view that shows every drawn node and every label at rest. allNodes ignores the
  // persona, for the first fit, so the view does not change with the filter.
  fitFor(allNodes) {
    if (!this.layout) {
      return { x: 0, y: 0, k: 1 };
    }
    const nodes = allNodes
      ? this.layout.nodes.map((placed) => this.withMoved(placed))
      : this.positionedNodes();
    const categories = allNodes
      ? this.layout.categories
      : this.shownCategories(nodes);
    const { placements, circles, fixed } = this.labelPlan(
      nodes,
      categories,
      []
    );
    const boxes = [
      ...circles.map((circle) => ({
        left: circle.x - circle.r,
        right: circle.x + circle.r,
        top: circle.y - circle.r,
        bottom: circle.y + circle.r
      })),
      ...fixed,
      ...[...placements.values()].map((spot) => spot.box)
    ];
    const bounds = boundsOf(boxes);
    if (!bounds) {
      return { x: 0, y: 0, k: 1 };
    }
    const extent = [
      [FIT_MARGIN, FIT_MARGIN],
      [VIEW_WIDTH - FIT_MARGIN, VIEW_HEIGHT - FIT_MARGIN]
    ];
    return fitTransform(bounds, extent, { min: 0.05, max: 4 });
  }

  // The pan limit in layout units: the whole layout box and its labels, plus a margin.
  panExtent() {
    const fit = this.fitFor(true);
    const left = (FIT_MARGIN - fit.x) / fit.k;
    const top = (FIT_MARGIN - fit.y) / fit.k;
    const right = (VIEW_WIDTH - FIT_MARGIN - fit.x) / fit.k;
    const bottom = (VIEW_HEIGHT - FIT_MARGIN - fit.y) / fit.k;
    const size = this.layout.size;
    // A fixed margin left a drag at the fit about 100px of travel before it stopped.
    const marginX = Math.max(PAN_MARGIN, (VIEW_WIDTH * PAN_VIEW_SHARE) / fit.k);
    const marginY = Math.max(
      PAN_MARGIN,
      (VIEW_HEIGHT * PAN_VIEW_SHARE) / fit.k
    );
    return [
      [Math.min(left, 0) - marginX, Math.min(top, 0) - marginY],
      [Math.max(right, size) + marginX, Math.max(bottom, size) + marginY]
    ];
  }

  // Draws a fit at once, and tells d3-zoom when it is wired, so a later gesture starts there.
  applyFit(fit, duration) {
    this.fitScale = fit.k;
    if (this.panZoom && typeof this.panZoom.fitTo === "function") {
      this.panZoom.fitTo(fit, duration);
      if (!duration) {
        this.applyZoom(fit);
      }
    } else {
      this.applyZoom(fit);
    }
  }

  get graphModel() {
    if (!this.layout) {
      return undefined;
    }
    const active = this.activeId;
    const linked = new Set();
    const edges = [];
    this.layout.edges.forEach((edge) => {
      if (!this.isNodeShown(edge.source) || !this.isNodeShown(edge.target)) {
        return;
      }
      if (active && (edge.source === active || edge.target === active)) {
        linked.add(edge.source);
        linked.add(edge.target);
        const from = this.moved[edge.source] || { x: edge.x1, y: edge.y1 };
        const to = this.moved[edge.target] || { x: edge.x2, y: edge.y2 };
        const skill = this.model.skills.get(edge.source);
        edges.push({
          key: edge.id,
          className: EVIDENCE_EDGE_CLASS[skill ? skill.evidence : 1],
          x1: from.x,
          y1: from.y,
          x2: to.x,
          y2: to.y
        });
      }
    });
    const shown = this.positionedNodes();
    const categories = this.shownCategories(shown);
    const extraIds = active
      ? [active, ...[...linked].filter((id) => id !== active)]
      : [];
    const { placements } = this.labelPlan(shown, categories, extraIds);
    const nodes = shown.map((node) => {
      const isActive = node.id === active;
      const isLinked = linked.has(node.id) && !isActive;
      const classes = [`graph-node node-${node.kind}`];
      const evidence = this.evidenceOfNode(node);
      if (node.kind === "skill") {
        classes.push(`evidence-${evidence}`);
      }
      if (node.isRetired) {
        classes.push("is-retired");
      }
      if (isActive) {
        classes.push("is-active");
      } else if (isLinked) {
        classes.push("is-linked");
      } else if (active) {
        classes.push("is-dim");
      }
      const spot = placements.get(node.id);
      const ringWidth = EVIDENCE_RING_WIDTH[evidence];
      const kindLabel = node.isRetired
        ? `${KIND_LABELS[node.kind]}, retired`
        : KIND_LABELS[node.kind];
      return {
        key: node.id,
        id: node.id,
        className: classes.join(" "),
        cx: node.x,
        cy: node.y,
        r: node.radius,
        hasRing: ringWidth > 0,
        ringR: node.radius + EVIDENCE_RING_GAP + ringWidth / 2,
        title: `${node.name} (${kindLabel})`,
        showLabel: Boolean(spot),
        labelLines: (spot ? spot.lines : [labelOf(node)]).map((text, i) => ({
          key: `${node.id}-${i}`,
          text,
          dy: i === 0 ? 0 : LINE_HEIGHT * this.labelScale
        })),
        labelX: spot ? spot.x : node.x,
        labelY: spot ? spot.y : node.y,
        anchor: spot ? spot.anchor : "start"
      };
    });
    return {
      viewBox: `0 0 ${VIEW_WIDTH} ${VIEW_HEIGHT}`,
      labelStyle: `--label-scale: ${this.labelScale}`,
      layoutSize: this.layout.size,
      transform: this.zoomTransform,
      edges,
      nodes,
      categories
    };
  }

  handleNodeEnter(event) {
    this.hoverId = event.currentTarget.dataset.id;
  }

  handleNodeLeave() {
    this.hoverId = undefined;
  }

  handleNodeClick(event) {
    const id = event.currentTarget.dataset.id;
    this.selectedNodeId = this.selectedNodeId === id ? undefined : id;
    if (this.selectedNodeId && this.model.skills.has(id)) {
      this.selectSkill(id);
    }
  }

  // ---------- pan, zoom and drag ----------

  // Wires d3-zoom to the SVG once per SVG element and d3-drag to the nodes once per node set.
  // Guarded, so the re-render each zoom or drag step causes binds nothing new. A new layout on
  // the same SVG is fitted again.
  bindGraphInteractions() {
    if (!this.engine || !this.layout) {
      return;
    }
    const svg = this.template.querySelector(".graph-svg");
    if (!svg) {
      return;
    }
    if (svg !== this.boundSvg || this.layout !== this.boundLayout) {
      this.unbindGraph();
      this.boundSvg = svg;
      this.boundLayout = this.layout;
      const fit = this.fitFor(true);
      this.panZoom = attachPanZoom(this.engine, svg, {
        extent: VIEW_EXTENT,
        translateExtent: this.panExtent(),
        min: fit.k * MIN_ZOOM_OF_FIT,
        max: fit.k * MAX_ZOOM_OF_FIT,
        // One finger on a touch screen scrolls the page while the graph sits at its fit.
        rest: fit.k,
        // A plain wheel scrolls the page. Ctrl with the wheel, or a pinch, zooms.
        ctrlWheel: true,
        onZoom: (transform) => this.applyZoom(transform),
        // A wheel and a touch pinch are each sent once per gesture. A drag pan is not sent.
        onGestureEnd: (gesture) => {
          if (gesture === "wheel" || gesture === "pinch") {
            this.trackZoom(gesture);
          }
        }
      });
      const canZoom = Boolean(this.panZoom);
      if (this.canZoom !== canZoom) {
        this.canZoom = canZoom;
      }
      this.applyFit(fit);
    }
    // Keyed by the drawn ids, so a persona change that swaps nodes binds the new ones.
    const nodes = this.template.querySelectorAll(".graph-node");
    const nodeKey = [...nodes].map((node) => node.dataset.id).join(",");
    if (nodes.length && nodeKey !== this.boundNodeKey) {
      this.boundNodeKey = nodeKey;
      attachNodeDrag(this.engine, nodes, {
        position: (id) => this.positionOf(id),
        onDrag: (id, x, y) => this.moveNode(id, x, y),
        onEnd: (id) => this.endDrag(id)
      });
    }
  }

  unbindGraph() {
    if (this.panZoom) {
      this.panZoom.detach();
    }
    this.panZoom = undefined;
    this.boundSvg = undefined;
    this.boundLayout = undefined;
    this.boundNodeKey = "";
  }

  applyZoom(transform) {
    this.zoomTransform = `translate(${transform.x},${transform.y}) scale(${transform.k})`;
    this.zoomScale = transform.k;
  }

  positionOf(id) {
    if (this.moved[id]) {
      return this.moved[id];
    }
    const node =
      this.layout && this.layout.nodes.find((item) => item.id === id);
    return node ? { x: node.x, y: node.y } : undefined;
  }

  // Keeps a dragged node inside the layout box, radius included, like the layout does.
  moveNode(id, x, y) {
    const node =
      this.layout && this.layout.nodes.find((item) => item.id === id);
    if (!node || !Number.isFinite(x) || !Number.isFinite(y)) {
      return;
    }
    this.moved = { ...this.moved, [id]: this.clampToBox(node, x, y) };
    this.movedSize = this.layout.size;
    this.draggedId = id;
  }

  // A drag that moved its node is kept for the visit and sent once. A click sends nothing.
  endDrag(id) {
    if (this.draggedId !== id) {
      return;
    }
    this.draggedId = undefined;
    writePositions(this.layout.size, this.moved);
    trackEvent(EVENTS.GRAPH_LAYOUT_CHANGED, { action: "drag" });
  }

  // The graph takes focus for arrow key panning only when pan and zoom are wired.
  get graphTabIndex() {
    return this.canZoom ? "0" : "-1";
  }

  // The zoom level against the fitted view, so the graph opens at 100%.
  get zoomLabel() {
    const scale = this.fitScale ? this.zoomScale / this.fitScale : 1;
    return `Zoom ${Math.round(scale * 100)}%`;
  }

  easeMs() {
    return isReduced() ? 0 : EASE_MS;
  }

  // control is one of in, out, wheel, pinch or keyboard. No node name or id is sent.
  trackZoom(control) {
    trackEvent(EVENTS.GRAPH_ZOOM_USED, { control });
  }

  handleZoomIn() {
    if (this.panZoom) {
      this.panZoom.zoomIn(this.easeMs());
      this.trackZoom("in");
    }
  }

  handleZoomOut() {
    if (this.panZoom) {
      this.panZoom.zoomOut(this.easeMs());
      this.trackZoom("out");
    }
  }

  // Shows every drawn node and label, dragged ones where they are.
  handleFit() {
    this.applyFit(this.fitFor(false), this.easeMs());
    trackEvent(EVENTS.GRAPH_LAYOUT_CHANGED, { action: "fit" });
  }

  // Puts every dragged node back, forgets them for the visit and fits the whole graph.
  handleResetLayout() {
    this.moved = {};
    if (this.layout) {
      writePositions(this.layout.size, {});
    }
    this.applyFit(this.fitFor(true), this.easeMs());
    trackEvent(EVENTS.GRAPH_LAYOUT_CHANGED, { action: "reset_layout" });
  }

  // Arrow keys on the focused graph pan it. The key's own page scroll is cancelled only when the
  // graph handles it. The event is sent once each time the graph has focus, not once per press.
  handleGraphKeydown(event) {
    const move = PAN_KEYS[event.key];
    if (!move || !this.panZoom || event.altKey || event.ctrlKey) {
      return;
    }
    event.preventDefault();
    this.panZoom.panBy(move[0], move[1]);
    if (!this.keyboardPanTracked) {
      this.keyboardPanTracked = true;
      this.trackZoom("keyboard");
    }
  }

  handleGraphBlur() {
    this.keyboardPanTracked = false;
  }

  get graphSelectionText() {
    const id = this.selectedNodeId;
    if (!id || !this.model) {
      return "";
    }
    const names = (ids, map, text) =>
      ids.map((key) => (text ? text(map.get(key)) : map.get(key).name)).sort();
    let name;
    let lines;
    let evidence = "";
    const skill = this.model.skills.get(id);
    if (skill) {
      name = skill.name;
      lines = [
        ...names(skill.roleIds, this.model.roles),
        ...names(skill.projectIds, this.model.projects),
        ...names(
          skill.certificationIds,
          this.model.certifications,
          certificationText
        )
      ];
      evidence = evidenceSentence(skill, this.model.certifications);
    } else {
      const work =
        this.model.roles.get(id) ||
        this.model.projects.get(id) ||
        this.model.certifications.get(id);
      if (!work) {
        return "";
      }
      name = work.isRetired ? certificationText(work) : work.name;
      lines = [...this.model.skills.values()]
        .filter(
          (candidate) =>
            this.isSkillShown(candidate) &&
            (candidate.roleIds.includes(id) ||
              candidate.projectIds.includes(id) ||
              candidate.certificationIds.includes(id))
        )
        .map((candidate) => candidate.name)
        .sort();
    }
    const text = lines.length
      ? `${name}: ${lines.join(", ")}.`
      : `${name}: no connections.`;
    return evidence ? `${text} ${evidence}` : text;
  }

  // ---------- legend ----------

  get hasCertifications() {
    return Boolean(this.model) && this.model.certifications.size > 0;
  }

  get hasRetired() {
    return (
      Boolean(this.model) &&
      [...this.model.certifications.values()].some((item) => item.isRetired)
    );
  }

  // ---------- accessible list ----------

  // One entry per graph node for screen readers, naming every node it connects to. The SVG is
  // hidden from assistive technology, so this list is the graph's text equivalent.
  get accessibleNodes() {
    if (!this.model) {
      return [];
    }
    const nodes = this.graphNodes().filter((node) => this.isNodeShown(node.id));
    const labels = new Map(nodes.map((node) => [node.id, node.name]));
    const connections = new Map(nodes.map((node) => [node.id, []]));
    this.shownLinks.forEach((link) => {
      connections.get(link.source).push(labels.get(link.target));
      connections.get(link.target).push(labels.get(link.source));
    });
    return nodes.map((node) => {
      const connected = connections.get(node.id);
      const kind = node.isRetired
        ? `${KIND_LABELS[node.kind]}, retired`
        : KIND_LABELS[node.kind];
      const skill = node.kind === "skill" && this.model.skills.get(node.id);
      const evidence = skill
        ? evidenceSentence(skill, this.model.certifications)
        : "";
      const base = connected.length
        ? `${node.name}, ${kind}. Connected to ${connected.join(", ")}.`
        : `${node.name}, ${kind}. No connections.`;
      return {
        id: node.id,
        text: evidence ? `${base} ${evidence}` : base,
        connectionCount: connected.length
      };
    });
  }

  // The links whose two ends both show under the persona filter.
  get shownLinks() {
    if (!this.model) {
      return [];
    }
    return this.model.links.filter(
      (link) => this.isNodeShown(link.source) && this.isNodeShown(link.target)
    );
  }

  get summary() {
    const nodeCount = this.accessibleNodes.length;
    const linkCount = this.shownLinks.length;
    const nodeWord = nodeCount === 1 ? "item" : "items";
    const linkWord = linkCount === 1 ? "connection" : "connections";
    return `${nodeCount} ${nodeWord} and ${linkCount} ${linkWord}.`;
  }
}
