/**
 * Reads the release facts the product cards show, from GitHub, when the site is built.
 *
 * PROTOTYPE (SPAP-208). No product fact is typed anywhere in the site. The words on a card live in
 * c/productData and every version, date and count comes from this read. Only the repositories in
 * PRODUCTS are read, and only the fields below are kept. Each one is checked against a strict
 * shape, so nothing written in a release can reach a page as text.
 *
 *   node build/product-facts.mjs --write-fixtures       read GitHub and save web/fixtures
 *   node build/product-facts.mjs --out <file> [--previous <file or https address>]
 *
 * When GitHub cannot be read the last good file is used and marked stale, with its own read date.
 * With no last good file there are no facts, and a card then shows no version at all.
 * GITHUB_TOKEN is used when it is set, for the higher rate limit. It is never printed.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const REPO_DIR = path.resolve(here, '../..');
export const FIXTURE_FILE = path.join(REPO_DIR, 'web/fixtures/product-facts.json');
const DEPLOY_WORKFLOW = path.join(REPO_DIR, '.github/workflows/deploy.yml');

/** The only repositories this file reads. image is set where the project ships a container. */
export const PRODUCTS = Object.freeze([
  { key: 'glassops', repo: 'glassops-platform/glassops', image: 'glassops-platform/glassops' },
  { key: 'setup-salesforce-cli', repo: 'rdbumstead/setup-salesforce-action' }
]);

/** A product with a final release inside this many days is active. */
export const ACTIVE_DAYS = 90;

const FINAL_TAG = /^v?\d{1,4}\.\d{1,4}\.\d{1,4}$/;
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
const DIGEST = /^sha256:[0-9a-f]{64}$/;
const DAY = 24 * 60 * 60 * 1000;

function must(value, shape, what) {
  if (typeof value !== 'string' || !shape.test(value)) throw new Error(`${what} is not in the expected shape`);
  return value;
}

/** Active, quiet or archived, worked out from the read and never typed. */
export function statusOf({ archived, publishedAt }, readAt) {
  if (archived) return 'archived';
  return Date.parse(readAt) - Date.parse(publishedAt) <= ACTIVE_DAYS * DAY ? 'active' : 'quiet';
}

async function getJson(url, headers, get) {
  const response = await get(url, { headers, signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error(`${new URL(url).pathname} answered ${response.status}`);
  return response.json();
}

/** One repository: its archived flag, its latest final release and how many it has made. */
export async function readRepo(repo, { get = fetch, token } = {}) {
  const headers = {
    Accept: 'application/vnd.github+json',
    ...(token ? { Authorization: `Bearer ${token}` } : {})
  };
  const api = `https://api.github.com/repos/${repo}`;
  const about = await getJson(api, headers, get);
  const latest = await getJson(`${api}/releases/latest`, headers, get);
  let finalReleases = 0;
  for (let page = 1; page <= 10; page += 1) {
    const rows = await getJson(`${api}/releases?per_page=100&page=${page}`, headers, get);
    finalReleases += rows.filter((row) => !row.draft && !row.prerelease && FINAL_TAG.test(row.tag_name)).length;
    if (rows.length < 100) break;
  }
  return {
    tag: must(latest.tag_name, FINAL_TAG, `${repo} latest tag`),
    publishedAt: must(latest.published_at, ISO_TIME, `${repo} release date`),
    finalReleases,
    archived: about.archived === true
  };
}

/** The image digest this site's own deploy workflow pins, read from the file in this repository. */
export function pinnedDigest(workflow = fs.readFileSync(DEPLOY_WORKFLOW, 'utf8')) {
  const match = workflow.match(/GLASSOPS_IMAGE:\s*\S+@(sha256:[0-9a-f]{64})/);
  return match ? match[1] : null;
}

/** The final version whose published image has the digest, newest first, or null. */
export async function versionOfDigest(image, digest, { get = fetch } = {}) {
  must(digest, DIGEST, 'pinned digest');
  const { token } = await getJson(`https://ghcr.io/token?scope=repository:${image}:pull`, {}, get);
  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.oci.image.index.v1+json, application/vnd.docker.distribution.manifest.list.v2+json'
  };
  const { tags } = await getJson(`https://ghcr.io/v2/${image}/tags/list?n=1000`, headers, get);
  for (const tag of tags.filter((name) => /^v\d+\.\d+\.\d+$/.test(name)).reverse()) {
    const response = await get(`https://ghcr.io/v2/${image}/manifests/${tag}`, {
      method: 'HEAD',
      headers,
      signal: AbortSignal.timeout(15000)
    });
    if (response.ok && response.headers.get('docker-content-digest') === digest) return tag;
  }
  return null;
}

/** Every product's facts. Any failed read throws, so a card never mixes old and new facts. */
export async function readProductFacts({ get = fetch, token = process.env.GITHUB_TOKEN, now = new Date() } = {}) {
  const readAt = `${now.toISOString().slice(0, 19)}Z`;
  const products = {};
  for (const { key, repo, image } of PRODUCTS) {
    const facts = await readRepo(repo, { get, token });
    facts.status = statusOf(facts, readAt);
    if (image) {
      facts.deployDigest = pinnedDigest();
      facts.deployTag = facts.deployDigest ? await versionOfDigest(image, facts.deployDigest, { get }) : null;
    }
    products[key] = facts;
  }
  return { readAt, stale: false, products };
}

async function previousFacts(source, get = fetch) {
  if (!source) return null;
  try {
    const data = /^https:/.test(source)
      ? await getJson(source, {}, get)
      : JSON.parse(fs.readFileSync(source, 'utf8'));
    return data && data.products && ISO_TIME.test(data.readAt) ? data : null;
  } catch (error) {
    return null;
  }
}

/** A fresh read, else the last good one marked stale, else no facts at all. It never throws. */
export async function factsOrFallback(options = {}) {
  try {
    return await readProductFacts(options);
  } catch (error) {
    console.log(`The product facts could not be read: ${error.message}`);
    const last = await previousFacts(options.previous, options.get);
    return last ? { ...last, stale: true } : { readAt: null, stale: true, products: {} };
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const after = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
  const file = args.includes('--write-fixtures') ? FIXTURE_FILE : after('--out');
  if (!file) throw new Error('Give --write-fixtures or --out <file>.');
  const facts = args.includes('--write-fixtures')
    ? await readProductFacts()
    : await factsOrFallback({ previous: after('--previous') });
  fs.writeFileSync(file, `${JSON.stringify(facts, null, 2)}\n`);
  console.log(JSON.stringify(facts, null, 2));
}
