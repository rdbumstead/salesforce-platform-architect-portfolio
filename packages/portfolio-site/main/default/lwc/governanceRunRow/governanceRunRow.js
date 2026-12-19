/**
 * @description       : One governed deploy or one drill as a native details row, drawn for
 *                      c/governanceEvidence. It renders in the light DOM, so its rows sit in the
 *                      parent's tree and the parent can still find the tour's run link and open
 *                      the details around it. The run is a view built by c/governanceEvidence.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @Created           : 12/19/2026
 **/
import { LightningElement, api } from "lwc";

export default class GovernanceRunRow extends LightningElement {
  static renderMode = "light";

  /** The run view the parent built, for a deploy or a drill. */
  @api run;

  /** deploy or drill. Anything but drill draws a deploy. */
  @api kind;

  get isDrill() {
    return this.kind === "drill";
  }
}
