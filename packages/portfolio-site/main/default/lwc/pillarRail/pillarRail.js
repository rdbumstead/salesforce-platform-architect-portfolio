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
 *                      API Reference joins the API Lab and GlassOps joins Governance as a sub pill
 *                      from c/pillarData, a second half attached to its parent pill. Each half is
 *                      its own link and the half that is the page carries aria-current. On a phone
 *                      the sub half shows a short label and keeps its full name for a screen reader.
 * @author
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @trailhead         : https://www.salesforce.com/trailblazer/rbumstead
 * @Created           : 12/08/2026
 **/
import { LightningElement, api, wire } from "lwc";
import { CurrentPageReference } from "lightning/navigation";
import basePath from "@salesforce/community/basePath";
import { PILLARS, RAIL_SUB_PILLS } from "c/pillarData";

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
      (pillar.subLinks || []).some((link) => within(link.url)) ||
      RAIL_SUB_PILLS.some((sub) => sub.parent === pillar.key && within(sub.url))
  );
}

/**
 * The sub pill a route belongs to: its own page or a page under it.
 * @param {string} route a route URL in the form toRouteUrl returns
 * @returns {object|undefined} the sub pill, or undefined for a page that is not one
 */
export function subPillForRoute(route) {
  const wanted = toRouteUrl(route).toLowerCase();
  if (!wanted) {
    return undefined;
  }
  return RAIL_SUB_PILLS.find(
    (sub) => wanted === sub.url || wanted.startsWith(`${sub.url}/`)
  );
}

/**
 * The eyebrow line for a pillar: "Pillar C · API Lab". The case header, the case study cards and the
 * page intros of the labs and Governance read the same line, so the letter leaves all of them in
 * one change. Until then this line is the one place outside the header menu that shows a letter.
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

  /**
   * One entry per pillar. A pillar with a sub pill carries it as `sub`, drawn as a second half
   * joined to the pillar's own pill. The group is current when either half is the page, and only
   * the half that is the page carries aria-current.
   */
  get pills() {
    const current = this.current;
    const sub = subPillForRoute(this.route);
    return PILLARS.map((pillar) => {
      const group = Boolean(current) && pillar.key === current.key;
      const subPill = RAIL_SUB_PILLS.find((item) => item.parent === pillar.key);
      const subOn =
        Boolean(subPill) && group && Boolean(sub) && sub.key === subPill.key;
      const on = group && !subOn;
      const itemClasses = ["item"];
      if (group) {
        itemClasses.push("item-current");
      }
      if (subPill) {
        itemClasses.push("item-joined");
      }
      return {
        key: pillar.key,
        href: pillar.href,
        short: pillar.shortLabel,
        label: pillar.pageLabel,
        ariaCurrent: on ? "page" : undefined,
        className: on
          ? "pill pill-current"
          : group
            ? "pill pill-current pill-parent"
            : "pill",
        itemClass: itemClasses.join(" "),
        sub: subPill
          ? {
              key: subPill.key,
              href: subPill.href,
              label: subPill.label,
              short: subPill.short,
              ariaCurrent: subOn ? "page" : undefined,
              className: subOn ? "pill pill-sub pill-current" : "pill pill-sub"
            }
          : undefined
      };
    });
  }

  get eyebrowText() {
    return this.showEyebrow ? pillarEyebrow(this.current) : "";
  }
}
