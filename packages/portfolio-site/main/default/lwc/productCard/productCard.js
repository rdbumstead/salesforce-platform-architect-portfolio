/**
 * @description       : PROTOTYPE (SPAP-208). One product card: what it is, its release facts and
 *                      its links. The facts and the line under them come from c/productData.
 *                      heading-level 2 is for a page whose h1 sits right above the cards and 3 is
 *                      for a section with its own h2.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @trailhead         : https://www.salesforce.com/trailblazer/rbumstead
 * @Created           : 12/17/2026
 **/
import { LightningElement, api } from "lwc";
import { productView } from "c/productData";

export default class ProductCard extends LightningElement {
  @api productKey;
  @api headingLevel = "3";

  get view() {
    return productView(this.productKey);
  }

  get isTop() {
    return String(this.headingLevel) === "2";
  }
}
