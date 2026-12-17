/**
 * @description       : PROTOTYPE (SPAP-208). The words for each product I maintain, and the one way
 *                      to turn its release facts into card text. No version, date or count is
 *                      written here. They come from c/productFacts, and a card with no facts says
 *                      so and shows no number. A product earns a place by being public, having a
 *                      final release and being mine to maintain.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @trailhead         : https://www.salesforce.com/trailblazer/rbumstead
 * @Created           : 12/17/2026
 **/
import basePath from "@salesforce/community/basePath";
import { readFacts } from "c/productFacts";

const SOURCE = [
  {
    key: "glassops",
    name: "GlassOps",
    kind: "Release pipeline for Salesforce",
    line: "Checks a change, records why it may ship, deploys only under that record and then reads the org back to confirm the result.",
    page: "glassops",
    repo: "https://github.com/glassops-platform/glassops"
  },
  {
    key: "setup-salesforce-cli",
    name: "Setup Salesforce CLI",
    kind: "GitHub Action",
    line: "Installs the Salesforce CLI in a workflow, signs it in and caches it, so a pipeline starts from a known state.",
    page: "",
    repo: "https://github.com/rdbumstead/setup-salesforce-action"
  }
];

/** The products in order. */
export const PRODUCTS = Object.freeze(
  SOURCE.map((item) => Object.freeze(item))
);

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec"
];

/** The words for each status the build works out. */
export const STATUS_WORDS = Object.freeze({
  active: "Active",
  quiet: "No release in 90 days",
  archived: "Archived"
});

/** The line a card shows when there are no facts to show. */
export const NO_FACTS =
  "No version is shown because the release list could not be read.";

/**
 * The UTC day of a timestamp, written "Dec 17, 2026", or an empty string.
 * @param {string} value an ISO time
 * @returns {string} the day
 */
export function dayOf(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})T/.exec(
    typeof value === "string" ? value : ""
  );
  const month = match ? MONTHS[Number(match[2]) - 1] : undefined;
  return month ? `${month} ${Number(match[3])}, ${match[1]}` : "";
}

/**
 * One product as a card shows it.
 * @param {string} key the product key
 * @param {object|null} facts the facts, from c/productFacts by default
 * @returns {object|null} the view, or null for an unknown key
 */
export function productView(key, facts = readFacts()) {
  const product = PRODUCTS.find((item) => item.key === key);
  if (!product) {
    return null;
  }
  const found = facts && facts.products ? facts.products[key] : undefined;
  const hasFacts = Boolean(found && found.tag);
  const day = facts ? dayOf(facts.readAt) : "";
  const rows = hasFacts
    ? [
        { key: "version", label: "Latest release", value: found.tag },
        { key: "date", label: "Released", value: dayOf(found.publishedAt) },
        {
          key: "count",
          label: "Final releases",
          value: String(found.finalReleases)
        },
        { key: "status", label: "Status", value: STATUS_WORDS[found.status] }
      ]
    : [];
  const fresh = `Read from GitHub on ${day}.`;
  const old = `GitHub could not be read at the last build, so these facts are from ${day}.`;
  const factsBasis = facts && facts.stale ? old : fresh;
  return {
    ...product,
    hasPage: Boolean(product.page),
    pageHref: product.page ? `${basePath || ""}/${product.page}` : "",
    releasesHref: `${product.repo}/releases`,
    hasFacts,
    rows,
    basis: hasFacts ? factsBasis : NO_FACTS,
    version: hasFacts ? found.tag : "",
    released: hasFacts ? dayOf(found.publishedAt) : "",
    deployVersion: (hasFacts && found.deployTag) || "",
    pageLabel: `Read how I built it: ${product.name}`,
    repoLabel: `View the code: ${product.name}`,
    releasesLabel: `See the releases: ${product.name}`
  };
}
