/**
 * @description       : The pillar rail: one row of links to the six pillars, placed at the top of
 *                      each pillar page. The pills come from c/pillarData, so a pillar renamed or
 *                      added there changes every rail. The pill for the page you are on carries
 *                      aria-current="page". The page is found from the current route, so a page
 *                      under a pillar (the API reference under the API Lab) marks its pillar too.
 *                      A page that belongs to no pillar draws the rail with no current pill. Hosts
 *                      whose intro has no eyebrow of its own can ask the rail to draw the
 *                      "Pillar C · API Lab" line under it. The case header draws the same line
 *                      from the same helpers, so the two always agree.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @trailhead         : https://www.salesforce.com/trailblazer/rbumstead
 * @Created           : 12/08/2026
 **/
import { LightningElement, api, wire } from "lwc";
import { CurrentPageReference } from "lightning/navigation";
import basePath from "@salesforce/community/basePath";
import { PILLARS } from "c/pillarData";

/**
 * Turns a path into a route URL: the part after the base path, with no leading or trailing
 * slash, so the home page is "".
 * @param {string} path a site path
 * @returns {string} the route URL
 */
export function toRouteUrl(path) {
  let route = typeof path === "string" ? path : "";
  const base = basePath || "";
  if (base && (route === base || route.startsWith(`${base}/`))) {
    route = route.slice(base.length);
  }
  return route.replace(/^\/+|\/+$/g, "");
}

/**
 * The route URL of the page in the window, or "" where there is no window.
 * @returns {string} the route URL
 */
export function currentRouteUrl() {
  try {
    return toRouteUrl(window.location.pathname || "");
  } catch {
    return "";
  }
}

/**
 * The pillar a route belongs to: its own page, one of its sub links, or a page under either.
 * @param {string} route a route URL in the form toRouteUrl returns
 * @returns {object|undefined} the pillar, or undefined for a page in no pillar
 */
export function pillarForRoute(route) {
  const wanted = toRouteUrl(route).toLowerCase();
  if (!wanted) {
    return undefined;
  }
  const within = (url) => wanted === url || wanted.startsWith(`${url}/`);
  return PILLARS.find(
    (pillar) =>
      within(pillar.url) ||
      (pillar.subLinks || []).some((link) => within(link.url))
  );
}

/**
 * The eyebrow line for a pillar: "Pillar C · API Lab".
 * @param {object} pillar a pillar from c/pillarData
 * @returns {string} the line, or "" with no pillar
 */
export function pillarEyebrow(pillar) {
  return pillar ? `Pillar ${pillar.letter} · ${pillar.pageLabel}` : "";
}

export default class PillarRail extends LightningElement {
  /** Draw the "Pillar X · name" line under the rail, for a host whose intro has none. */
  @api showEyebrow = false;

  route = currentRouteUrl();

  @wire(CurrentPageReference)
  wiredPageReference() {
    this.route = currentRouteUrl();
  }

  connectedCallback() {
    this.route = currentRouteUrl();
  }

  get current() {
    return pillarForRoute(this.route);
  }

  get pills() {
    const current = this.current;
    return PILLARS.map((pillar) => {
      const on = Boolean(current) && pillar.key === current.key;
      return {
        key: pillar.key,
        href: pillar.href,
        letter: pillar.letter,
        label: pillar.pageLabel,
        ariaCurrent: on ? "page" : undefined,
        className: on ? "pill pill-current" : "pill",
        itemClass: on ? "item item-current" : "item"
      };
    });
  }

  get eyebrowText() {
    return this.showEyebrow ? pillarEyebrow(this.current) : "";
  }
}
