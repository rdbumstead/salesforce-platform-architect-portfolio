/**
 * Page states the page checks render on top of the built data. The sample data has reviews, so
 * a check run on it never sees the Testimonials page with none, which is what the live site
 * shows today. A state names a route and the reads to empty, and a check loads that route a
 * second time with those reads set to an empty list in the page's site-data block. The page
 * itself is not rebuilt. The block is rewritten in the response the browser receives, so a
 * state works on a served dist and on a live base alike.
 */
import { scriptJson } from "./pages.mjs";

/** The extra states. Each is checked as its own target, beside the page as built. */
export const PAGE_STATES = Object.freeze([
  Object.freeze({
    route: "/testimonials",
    name: "no reviews",
    empty: Object.freeze(["TestimonialController.getApprovedTestimonials"])
  })
]);

const SITE_DATA_BLOCK =
  /(<script[^>]*\bid="site-data"[^>]*>)([\s\S]*?)(<\/script>)/;

/**
 * The page with the named reads set to an empty list in its site-data block. A page with no
 * block, or a block that does not parse, comes back unchanged.
 * @param {string} html the page
 * @param {string[]} keys the read keys to empty
 * @returns {string} the page
 */
export function emptyReads(html, keys) {
  const match = html.match(SITE_DATA_BLOCK);
  if (!match) return html;
  let data;
  try {
    data = JSON.parse(match[2]);
  } catch (error) {
    return html;
  }
  data.reads = { ...(data.reads || {}) };
  keys.forEach((key) => {
    data.reads[key] = [];
  });
  // The build's own escaping, so a value can never close the script element early.
  const json = scriptJson(data);
  return html.replace(SITE_DATA_BLOCK, (all, open, body, close) => `${open}${json}${close}`);
}

/**
 * The targets a check walks: every route as built, then each state whose route is among them.
 * A plain route is a string, as before. A state is an object with its route, a label for the
 * report and the reads it empties.
 * @param {string[]} routes the routes as built
 * @param {ReadonlyArray<object>} [states] the states
 * @returns {Array<string|object>} the targets
 */
export function withStates(routes, states = PAGE_STATES) {
  const present = new Set(routes);
  return [
    ...routes,
    ...states
      .filter((state) => present.has(state.route))
      .map((state) => ({
        route: state.route,
        label: `${state.route} (${state.name})`,
        empty: state.empty
      }))
  ];
}

/** The path a target loads. */
export function targetPath(target) {
  return typeof target === "string" ? target : target.route;
}

/** The name a target goes by in a report. */
export function targetLabel(target) {
  return typeof target === "string" ? target : target.label;
}

/**
 * Loads a target in the page. A state target has its document's site-data block rewritten
 * on the way in, and only for that one load.
 * @param {import("playwright").Page} page the page
 * @param {string} base the site's base URL
 * @param {string|object} target the target
 * @param {object} [options] page.goto options
 */
export async function gotoTarget(page, base, target, options = {}) {
  const url = `${base}${targetPath(target)}`;
  if (typeof target === "string") {
    await page.goto(url, options).catch(() => {});
    return;
  }
  const matcher = (requestUrl) =>
    requestUrl.pathname === new URL(url).pathname;
  const handler = async (route) => {
    if (route.request().resourceType() !== "document") return route.fallback();
    const response = await route.fetch();
    const body = emptyReads(await response.text(), target.empty);
    return route.fulfill({ response, body });
  };
  await page.route(matcher, handler);
  try {
    await page.goto(url, options).catch(() => {});
  } finally {
    await page.unroute(matcher, handler);
  }
}
