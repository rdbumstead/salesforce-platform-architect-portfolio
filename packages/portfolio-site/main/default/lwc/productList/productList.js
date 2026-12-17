/**
 * @description       : PROTOTYPE (SPAP-208). The products the home page shows, in order. This is
 *                      the one place to add one. The section, the hero line, the Work menu, the
 *                      case study grid, the showcase check and the build's GitHub read all follow
 *                      this list. A product marked featured gets the full card, and every other
 *                      product is a row beneath it. No version, date or count belongs here.
 *                      Keep this file free of imports, because the static build reads it too.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @trailhead         : https://www.salesforce.com/trailblazer/rbumstead
 * @Created           : 12/17/2026
 **/

/**
 * key       the name the release facts are kept under
 * kind      a few words on what sort of product it is
 * line      one sentence on what it does
 * heroText  the end of the hero line, used only when the product is featured
 * intro     the line under the section heading when it is the only product
 * page      its page on this site, or empty
 * repo      its public repository, which the build reads the release facts from
 * image     its container image on GHCR, when this site's deploys pin one
 */
export const PRODUCT_LIST = [
  {
    key: "glassops",
    name: "GlassOps",
    featured: true,
    kind: "Release pipeline for Salesforce",
    line: "Checks a change, records why it may ship, deploys only under that record and then reads the org back to confirm the result.",
    heroText: "an open source release pipeline for Salesforce",
    intro:
      "A case study shows one build. This is the tool I keep releasing, and this site's own production deploys run on it.",
    page: "glassops",
    repo: "https://github.com/glassops-platform/glassops",
    image: "glassops-platform/glassops"
  }
];
