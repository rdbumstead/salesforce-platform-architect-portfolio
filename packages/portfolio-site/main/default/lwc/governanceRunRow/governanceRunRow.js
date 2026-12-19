/**
 * @description       : One governed deploy or one drill as a native details row, drawn for
 *                      c/governanceEvidence. The run is a view built by c/governanceEvidence.
 *                      The tour asks the row to open itself with open(), and focus() opens it and
 *                      puts focus on the run link, because the link sits inside a details element
 *                      the parent cannot reach across the shadow boundary.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @Created           : 12/19/2026
 **/
import { LightningElement, api } from "lwc";

export default class GovernanceRunRow extends LightningElement {
  /** The run view the parent built, for a deploy or a drill. */
  @api run;

  /** deploy or drill. Anything but drill draws a deploy. */
  @api kind;

  /** Opens the row's details element, so what is inside it can be seen. */
  @api
  open() {
    const fold = this.template.querySelector('[data-id="run-fold"]');
    if (fold) {
      fold.open = true;
    }
  }

  /** Opens the row and focuses its run link without a second scroll. */
  @api
  focus() {
    this.open();
    const link = this.template.querySelector('[data-id="run-link"]');
    if (link) {
      link.focus({ preventScroll: true });
    }
  }

  get isDrill() {
    return this.kind === "drill";
  }
}
