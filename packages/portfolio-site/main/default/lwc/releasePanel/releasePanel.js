/**
 * @description       : The panel beside the home page hero. It shows two real runs of this site's
 *                      release pipeline in two tabs: a deploy GlassOps allowed and a drill it
 *                      refused. Each tab lists the steps in plain words and ends in a verdict.
 *                      The steps mark themselves off once when the page loads or a tab opens, then
 *                      rest. With reduced motion they are all marked from the start. Both tabs
 *                      share one grid cell, so changing tab never moves the page.
 *                      The runs are written here because they are two fixed events. The drill does
 *                      not claim that its plan or validation passed, because its record does not
 *                      show that.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @trailhead         : https://www.salesforce.com/trailblazer/rbumstead
 * @Created           : 12/30/2026
 **/
import { LightningElement } from "lwc";
import basePath from "@salesforce/community/basePath";
import { trackEvent, EVENTS } from "c/analyticsService";

/** The page that explains the release tool, and its key in c/productList. */
const PRODUCT = "glassops";

/** The two runs. A step's state is passed, refused, start or stopped. */
export const RUNS = Object.freeze([
  {
    key: "allowed",
    tab: "One it allowed",
    what: "A real change to this site",
    day: "Dec 30, 2026",
    steps: [
      { text: "The tests pass, checked against production", state: "passed" },
      {
        text: "I approve it, and GlassOps signs a permit",
        state: "passed"
      },
      { text: "The change goes live", state: "passed" },
      {
        text: "GlassOps checks production to confirm it matches",
        state: "passed"
      }
    ],
    verdict: "Allowed.",
    reason:
      "The signed permit names this exact change, so nothing else could ship under it."
  },
  {
    key: "refused",
    tab: "One it refused",
    what: "A drill, set up to fail",
    day: "Dec 22, 2026",
    steps: [
      {
        text: "A change deletes something, and nothing on it says so",
        state: "start"
      },
      {
        text: "GlassOps checks the rules and signs a refusal",
        state: "refused"
      },
      { text: "Nothing goes live", state: "stopped" }
    ],
    verdict: "Refused.",
    reason:
      "A change that deletes something has to say so first. This one didn't, so it stopped here."
  }
]);

export default class ReleasePanel extends LightningElement {
  selected = RUNS[0].key;

  get runs() {
    return RUNS.map((run) => {
      const isOn = run.key === this.selected;
      return {
        ...run,
        tabId: `tab-${run.key}`,
        panelId: `panel-${run.key}`,
        isOn: isOn ? "true" : "false",
        tabIndex: isOn ? "0" : "-1",
        panelClass: isOn ? "run run-on" : "run",
        verdictClass: `verdict verdict-${run.key}`,
        steps: run.steps.map((step, index) => ({
          ...step,
          key: `${run.key}-${index}`,
          cls: `step step-${step.state}`,
          isPassed: step.state === "passed",
          isRefused: step.state === "refused"
        }))
      };
    });
  }

  get pageHref() {
    return `${basePath || ""}/${PRODUCT}`;
  }

  handleTabClick(event) {
    this.selected = event.currentTarget.dataset.key;
  }

  /** The arrow keys, Home and End move between the tabs and open the one they land on. */
  handleTabKeydown(event) {
    const last = RUNS.length - 1;
    const at = RUNS.findIndex((run) => run.key === this.selected);
    const moves = {
      ArrowRight: at === last ? 0 : at + 1,
      ArrowLeft: at === 0 ? last : at - 1,
      Home: 0,
      End: last
    };
    if (!(event.key in moves)) {
      return;
    }
    event.preventDefault();
    const { key } = RUNS[moves[event.key]];
    this.selected = key;
    this.template.querySelector(`[role="tab"][data-key="${key}"]`).focus();
  }

  handlePageClick() {
    trackEvent(EVENTS.PRODUCT_LINK_FOLLOWED, {
      product: PRODUCT,
      featured: true,
      place: "hero"
    });
  }
}
