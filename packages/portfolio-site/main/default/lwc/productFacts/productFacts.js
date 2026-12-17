/**
 * @description       : PROTOTYPE (SPAP-208). The release facts the product cards show. On the
 *                      Salesforce site there are none, so a card shows its words and a link to
 *                      the releases. The static build replaces this module with the facts
 *                      build/product-facts.mjs read from GitHub, the way it replaces c/siteHost.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @trailhead         : https://www.salesforce.com/trailblazer/rbumstead
 * @Created           : 12/17/2026
 **/

/**
 * The release facts, or null where the page has none.
 * @returns {object|null} readAt, stale and products by key
 */
export function readFacts() {
  return null;
}
