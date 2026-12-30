/**
 * The rule built selection: what a selector model would pick, worked out by fixed rules with no
 * model. The evaluation harness's fake provider and the site's edge template letter both use it,
 * so the two can never drift. Pure code with no I/O, so a Pages Function can import it.
 *
 * The rules: rank the requirement categories by how many of their label and keywords occur in
 * the posting's title and text, keep the top three, and pick for each the two evidence items
 * tagged with it, highest priority first. Skills are those tagged with a top category, by
 * priority. Projects are ranked by how well they fit the posting, and priority only breaks a tie
 * (rankProjects). Only the current role carries bullets. The same posting and snapshot always give the same selection.
 *
 * viewForMode is the one filter for what a mode may read. Visitor mode keeps public and verified
 * items only, and the edge letter builds from that view, so an unverified item never reaches a
 * visitor.
 */

import { currentRole } from "./snapshot.js";
import { LIMITS } from "./validate-selection.js";

export const VIEW_MODES = ["owner", "visitor"];

const FAMILIES = ["engineer", "architect", "consultant", "admin"];

/** The items a mode may use: visitor mode sees public and verified items only. */
export function viewForMode(snapshot, mode) {
  if (!VIEW_MODES.includes(mode)) throw new Error(`Unknown mode "${mode}".`);
  const items = snapshot.items.filter(
    (item) =>
      item.visibility === "public" &&
      (mode === "owner" || item.verified === true)
  );
  return { ...snapshot, items };
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** True when phrase occurs in text as whole words, ignoring case. */
export function hasPhrase(text, phrase) {
  if (!phrase) return false;
  const pattern = new RegExp(
    `(^|[^A-Za-z0-9])${escapeRegExp(phrase.toLowerCase())}($|[^A-Za-z0-9])`
  );
  return pattern.test(String(text).toLowerCase());
}

/**
 * Ranks categories by how many of their keywords occur in text. Returns
 * [{ id, hits }] with at least one hit, most hits first, ties in the file's order.
 */
export function rankCategories(text, categories) {
  return categories
    .map((category, index) => ({
      id: category.id,
      index,
      hits: [category.label, ...category.keywords].filter((word) =>
        hasPhrase(text, word)
      ).length
    }))
    .filter((entry) => entry.hits > 0)
    .sort((a, b) => b.hits - a.hits || a.index - b.index)
    .map(({ id, hits }) => ({ id, hits }));
}

/** The hard filter kinds and the words that identify each in a flag. */
export const HARD_FILTER_WORDS = {
  degree: ["degree", "bachelor", "bachelor's", "master", "master's"],
  location: [
    "on site",
    "onsite",
    "on-site",
    "relocate",
    "relocation",
    "in the office",
    "hybrid",
    "location"
  ],
  citizenship: [
    "citizen",
    "citizenship",
    "clearance",
    "work authorization",
    "visa",
    "sponsorship"
  ]
};

export function titleFamily(title) {
  const lower = String(title).toLowerCase();
  if (lower.includes("architect")) return "architect";
  if (lower.includes("consultant")) return "consultant";
  if (lower.includes("admin")) return "admin";
  return lower.includes("engineer") || lower.includes("developer")
    ? "engineer"
    : FAMILIES[0];
}

function byPriority(a, b) {
  return a.priority - b.priority;
}

/** A shorter word in a project's name, such as "for" or "an", says nothing about its subject. */
const NAME_WORD_CHARS = 5;
/** Longer words that nearly every posting uses, so a match on one says nothing either. */
const COMMON_NAME_WORDS = new Set([
  "design",
  "education",
  "experience",
  "platform",
  "program",
  "project",
  "provider",
  "reference"
]);

/**
 * How closely an item's tags match what the posting asks for. The hits are divided by the square
 * root of the number of tags, so an item about one thing the job needs comes before an item that
 * touches many things.
 */
function closeness(item, hits) {
  const tags = item.tags || [];
  if (!tags.length) return 0;
  const sum = tags.reduce((total, tag) => total + (hits.get(tag) || 0), 0);
  return sum / Math.sqrt(tags.length);
}

/** How close a second item has to be, against the closest one for the same requirement. */
const SECOND_BEST = 0.6;

/** Categories that are one product. Work on a product the posting never names is not for that job. */
const PRODUCTS = new Set(["omnistudio", "experience-cloud", "data-360"]);
const namesOtherProduct = (item, hits) =>
  item.type === "bullet" &&
  item.tags.some((tag) => PRODUCTS.has(tag) && !hits.has(tag));

/**
 * The projects that fit a posting, best first. The fit is how closely its tags match, plus one for
 * each telling word of its name the posting also uses. A project with no fit is left out. Priority breaks a tie and nothing more, or the same few projects would go into every
 * letter whatever the job is.
 */
export function rankProjects(projects, text, ranked) {
  const hits = new Map(ranked.map((entry) => [entry.id, entry.hits]));
  const fit = (project) => {
    const words = new Set(
      project.text
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter(
          (word) =>
            word.length >= NAME_WORD_CHARS && !COMMON_NAME_WORDS.has(word)
        )
    );
    return (
      closeness(project, hits) +
      [...words].filter((word) => hasPhrase(text, word)).length
    );
  };
  return projects
    .map((project) => ({ project, fit: fit(project) }))
    .filter((entry) => entry.fit > 0)
    .sort((a, b) => b.fit - a.fit || byPriority(a.project, b.project))
    .map((entry) => entry.project);
}

/**
 * The selection, in the selector's answer shape.
 * @param {object} context posting { title, text }, snapshot (the mode's view), categories, and
 *   closeOnly, which keeps only the current role's bullets that fit the posting. A resume needs
 *   at least four of them, and a letter is better with one that fits than with four that do not.
 */
export function buildRuleSelection({
  posting,
  snapshot,
  categories,
  closeOnly = false
}) {
  const items = snapshot.items;
  const text = `${posting.title}\n${posting.text}`;
  const matched = rankCategories(text, categories);
  const ranked = matched.slice(0, 3);
  const hits = new Map(matched.map((entry) => [entry.id, entry.hits]));
  const family = titleFamily(posting.title);
  const headline =
    items.find((item) => item.id === `headline-${family}`) ||
    items.find((item) => item.type === "headline");
  const summary = items.find((item) => item.type === "summary");
  const topIds = new Set(ranked.map((entry) => entry.id));
  const scored = (list) =>
    [...list].sort((a, b) => {
      const hitA = a.tags.some((tag) => topIds.has(tag)) ? 0 : 1;
      const hitB = b.tags.some((tag) => topIds.has(tag)) ? 0 : 1;
      return hitA - hitB || byPriority(a, b);
    });
  // Only the current role, the one at the owner's current employer, carries the 4 to 6
  // bullets. Any other role marked current is included with none.
  const mainRole = currentRole(snapshot).role;
  const fits = (item) =>
    item.tags.some((tag) => topIds.has(tag)) && !namesOtherProduct(item, hits);
  const bulletsFor = (role) => {
    if (!mainRole || role.id !== mainRole.id) return [];
    const all = scored(
      items.filter((item) => item.type === "bullet" && item.roleId === role.id)
    );
    if (!closeOnly) return all.slice(0, 4);
    const close = all.filter(fits);
    return (close.length ? close : all.slice(0, 1)).slice(0, 4);
  };
  // A skill is only a name, so it stands behind work that shows the same thing.
  const isWork = (item) => item.type === "bullet" || item.type === "project";
  const closest = (a, b) =>
    Number(isWork(b)) - Number(isWork(a)) ||
    closeness(b, hits) - closeness(a, hits) ||
    byPriority(a, b);
  const requirements = ranked.map((entry) => {
    const tagged = items
      .filter(
        (item) =>
          item.type !== "headline" &&
          item.type !== "summary" &&
          item.tags.includes(entry.id) &&
          !namesOtherProduct(item, hits)
      )
      .sort(closest);
    // A lesser bullet is used only when nothing better shows the same thing.
    const better = tagged.filter(
      (item) => isWork(item) && (item.type === "project" || item.priority === 1)
    );
    const [first, second] = better.length ? better : tagged;
    // The second one has to be nearly as close, or it only fills space.
    const evidence = [first, second].filter(
      (item, index) =>
        item &&
        (index === 0 ||
          closeness(item, hits) >= closeness(first, hits) * SECOND_BEST)
    );
    const label =
      categories.find((category) => category.id === entry.id)?.label ||
      entry.id;
    return {
      requirement: label,
      match: evidence.length ? "strong" : "gap",
      evidence_ids: evidence.map((item) => item.id),
      note: ""
    };
  });
  const tagged = (type) =>
    scored(
      items.filter(
        (item) => item.type === type && item.tags.some((tag) => topIds.has(tag))
      )
    );
  const skills = tagged("skill").slice(0, 5);
  const projects = rankProjects(
    items.filter((item) => item.type === "project"),
    text,
    matched
  ).slice(0, LIMITS.projects[1]);
  const flags = Object.entries(HARD_FILTER_WORDS)
    .filter(
      ([kind, list]) =>
        kind !== "location" &&
        list.some((word) => hasPhrase(posting.text, word))
    )
    .map(([kind]) => `Posting asks for ${kind}`);
  if (/on site|in the office/i.test(posting.text))
    flags.push("Posting asks for on site location");
  return {
    title_family: family,
    top_requirements: requirements,
    headline_id: headline?.id || "",
    summary_id: summary?.id || "",
    roles: snapshot.roles.map((role) => ({
      role_id: role.id,
      include: role.current,
      bullet_ids: bulletsFor(role).map((item) => item.id)
    })),
    skill_ids: skills.map((item) => item.id),
    project_ids: projects.map((item) => item.id),
    hard_filter_flags: flags,
    missing_evidence_suggestions: requirements
      .filter((entry) => entry.match === "gap")
      .map((entry) => `No evidence for ${entry.requirement}`)
  };
}
