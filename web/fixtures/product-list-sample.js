/**
 * SAMPLE. The real product and one that does not exist, so the list layout can be drawn and checked
 * before a second product is real. No page of the live site uses this file.
 * Build it with PRODUCT_LIST and PRODUCT_FACTS set to the two sample files in this folder.
 */
export const PRODUCT_LIST = [
  {
    key: "glassops",
    name: "GlassOps",
    featured: true,
    kind: "Release pipeline for Salesforce",
    line: "Checks a change, records why it may ship, deploys only under that record and then reads the org back to confirm the result.",
    heroText: "an open source release pipeline for Salesforce",
    page: "glassops",
    repo: "https://github.com/glassops-platform/glassops",
    image: "glassops-platform/glassops"
  },
  {
    key: "sample-product",
    name: "Sample product",
    line: "A made up product, here only to show how a second one looks as a row under the featured card.",
    page: "",
    repo: "https://github.com/example/sample-product"
  }
];
