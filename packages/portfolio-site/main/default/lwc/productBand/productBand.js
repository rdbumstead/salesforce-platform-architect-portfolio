/**
 * @description       : PROTOTYPE (SPAP-208), direction A. The home page band after the pillars: one
 *                      card for each product in c/productData.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @trailhead         : https://www.salesforce.com/trailblazer/rbumstead
 * @Created           : 12/17/2026
 **/
import { LightningElement } from "lwc";
import { PRODUCTS } from "c/productData";
import { onSectionJump, revealSection } from "c/sectionJump";

export default class ProductBand extends LightningElement {
  products = PRODUCTS;

  connectedCallback() {
    this._offSectionJump = onSectionJump((section) =>
      revealSection(this.template, section)
    );
  }

  disconnectedCallback() {
    if (this._offSectionJump) {
      this._offSectionJump();
      this._offSectionJump = undefined;
    }
  }
}
