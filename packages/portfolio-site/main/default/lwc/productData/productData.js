/**
 * @description       : PROTOTYPE (SPAP-208). Joins the product list with its release facts and
 *                      turns both into the text the page shows. The words come from c/productList
 *                      and every version, date and count from c/productFacts. A product with no
 *                      facts shows no number and says why.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @trailhead         : https://www.salesforce.com/trailblazer/rbumstead
 * @Created           : 12/17/2026
 **/
import basePath from "@salesforce/community/basePath";
import { readFacts } from "c/productFacts";
import { PRODUCT_LIST } from "c/productList";

/** The products in order. */
export const PRODUCTS = Object.freeze(
  PRODUCT_LIST.map((item) => Object.freeze({ ...item }))
);

/** The one product told in full, or null when the list marks none. */
export const FEATURED = PRODUCTS.find((item) => item.featured === true) || null;

/** The products shown as rows, in list order. */
export const OTHERS = Object.freeze(
  PRODUCTS.filter((item) => item !== FEATURED)
);

/** The name of the group, used by the hero pill and the Work menu. */
export const PRODUCTS_LABEL = PRODUCTS.length > 1 ? "Products" : "Product";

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

/**
 * Where a product's release facts stand. FRESH and DATED carry facts. ORG is the copy of the site
 * that runs on Salesforce, which has no build step and so never reads GitHub. MISSING is a
 * product added since the last good read, on a build that could not read GitHub.
 */
export const FACT_STATES = Object.freeze({
  FRESH: "fresh",
  DATED: "dated",
  ORG: "org",
  MISSING: "missing"
});

/** The line that takes the place of the facts in the two states with none. */
export const NO_FACTS_TEXT = Object.freeze({
  [FACT_STATES.ORG]:
    "This copy of my site runs on Salesforce and does not read GitHub. See the releases for the current version.",
  [FACT_STATES.MISSING]:
    "GitHub could not be read at the last build, so no version is shown yet."
});

function stateOf(facts, hasFacts) {
  if (!facts) {
    return FACT_STATES.ORG;
  }
  if (!hasFacts) {
    return FACT_STATES.MISSING;
  }
  return facts.stale ? FACT_STATES.DATED : FACT_STATES.FRESH;
}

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
 * One product as the page shows it.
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
  const factState = stateOf(facts, hasFacts);
  const isOld = factState === FACT_STATES.DATED;
  const rows = hasFacts
    ? [
        { key: "version", label: "Latest release", value: found.tag },
        { key: "date", label: "Released", value: dayOf(found.publishedAt) },
        {
          key: "count",
          label: "Final releases",
          value: String(found.finalReleases)
        }
      ]
    : [];
  if (hasFacts && found.deployTag) {
    rows.push({
      key: "deploys",
      label: "This site deploys with",
      value: found.deployTag
    });
  }
  const basis = isOld
    ? `As of ${day}. GitHub could not be read at the last build.`
    : `Read from GitHub on ${day}.`;
  const status = hasFacts ? STATUS_WORDS[found.status] : "";
  return {
    ...product,
    hasPage: Boolean(product.page),
    pageHref: product.page ? `${basePath || ""}/${product.page}` : "",
    releasesHref: `${product.repo}/releases`,
    hasFacts,
    factState,
    rows,
    basis: hasFacts ? basis : NO_FACTS_TEXT[factState],
    status: status && isOld ? `${status} as of ${day}` : status,
    pageLabel: `Read how I built it: ${product.name}`,
    repoLabel: `View the code: ${product.name}`,
    releasesLabel: `See the releases: ${product.name}`
  };
}
