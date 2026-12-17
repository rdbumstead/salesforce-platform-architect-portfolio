/**
 * @description       : PROTOTYPE (SPAP-208), direction B. The list on the Products page: one card
 *                      for each product in c/productData, under the page intro.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @trailhead         : https://www.salesforce.com/trailblazer/rbumstead
 * @Created           : 12/17/2026
 **/
import { LightningElement } from "lwc";
import { PRODUCTS } from "c/productData";

export default class ProductIndex extends LightningElement {
  products = PRODUCTS;
}
