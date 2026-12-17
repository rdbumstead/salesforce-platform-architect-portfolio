/**
 * The product list the site shows, for the build scripts. The components import the same file
 * (c/productList), so a product is added in one place. PRODUCT_LIST names another file, which is
 * how the sample list in web/fixtures is drawn and checked.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

export const PRODUCT_LIST_FILE = process.env.PRODUCT_LIST
  ? path.resolve(process.env.PRODUCT_LIST)
  : path.resolve(here, '../../packages/portfolio-site/main/default/lwc/productList/productList.js');

const REPO = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)$/;

/** The products, read as a module from the file's text so its folder needs no package settings. */
export async function readProductList(file = PRODUCT_LIST_FILE) {
  const text = fs.readFileSync(file, 'utf8');
  const { PRODUCT_LIST } = await import(`data:text/javascript,${encodeURIComponent(text)}`);
  return PRODUCT_LIST;
}

/** The account/name of a product's repository. Anything but a plain GitHub address throws. */
export function repoOf(product) {
  const match = REPO.exec(product.repo || '');
  if (!match) throw new Error(`${product.key} has no GitHub repository address`);
  return match[1];
}
