/**
 * Reads the release facts the product section shows, from GitHub, when the site is built.
 *
 * No product fact is typed anywhere in the site. The words live in
 * c/productList and every version, date and count comes from this read. Only the repositories on
 * that list are read, and only the fields below are kept. Each one is checked against a strict
 * shape, so nothing written in a release can reach a page as text.
 *
 *   node build/product-facts.mjs --write-fixtures   read GitHub and save the committed copy
 *
 * A failed read never stops a build by itself. It uses the newest good copy, marked stale and with
 * its own read date, from the live site's /product-facts.json or the committed copy in
 * web/fixtures. The build fails only when that copy is more than MAX_AGE_DAYS old.
 * A product with an image also gets counts, read from its source at the release the deploy
 * workflow pins (build/glassops-counts.mjs). A count read that fails drops the counts and nothing
 * else, so the GlassOps page shows its wording with no numbers.
 * GITHUB_TOKEN is used when it is set, for the higher rate limit. It is never printed.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readProductList, repoOf } from './product-list.mjs';
import { checkCounts, readGlassopsCounts } from './glassops-counts.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const REPO_DIR = path.resolve(here, '../..');

/** The committed copy. PRODUCT_FACTS names another file, so any state can be drawn and checked. */
export const FIXTURE_FILE = process.env.PRODUCT_FACTS
  ? path.resolve(process.env.PRODUCT_FACTS)
  : path.join(REPO_DIR, 'web/fixtures/product-facts.json');

/** Where the live site keeps the facts its last build used. */
export const LIVE_COPY = 'https://ryanbumstead.com/product-facts.json';

const DEPLOY_WORKFLOW = path.join(REPO_DIR, '.github/workflows/deploy.yml');

/** A product with a final release inside this many days is active. */
export const ACTIVE_DAYS = 90;

/** A copy older than this fails the build. */
export const MAX_AGE_DAYS = 30;

const FINAL_TAG = /^v?\d{1,4}\.\d{1,4}\.\d{1,4}$/;
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
const DIGEST = /^sha256:[0-9a-f]{64}$/;
const DAY = 24 * 60 * 60 * 1000;

const isoNow = (now) => `${now.toISOString().slice(0, 19)}Z`;

function must(value, shape, what) {
  if (typeof value !== 'string' || !shape.test(value)) throw new Error(`${what} is not in the expected shape`);
  return value;
}

/** Active, quiet or archived, worked out from the dates and never typed. */
export function statusOf({ archived, publishedAt }, at) {
  if (archived) return 'archived';
  return Date.parse(at) - Date.parse(publishedAt) <= ACTIVE_DAYS * DAY ? 'active' : 'quiet';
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

/** The image tag the deploy workflow pins, such as 1.8.0-rc.2, or null. */
export function pinnedImageTag(workflow = fs.readFileSync(DEPLOY_WORKFLOW, 'utf8')) {
  const match = workflow.match(/GLASSOPS_IMAGE:\s*\S+:(\d[^@\s]*)@sha256:[0-9a-f]{64}/);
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

/** Every listed product's facts. Any failed read throws, so the page never mixes old and new. */
export async function readProductFacts({
  get = fetch,
  token = process.env.GITHUB_TOKEN,
  now = new Date(),
  list,
  log = console.log
} = {}) {
  const readAt = isoNow(now);
  const products = {};
  for (const item of list || (await readProductList())) {
    const facts = await readRepo(repoOf(item), { get, token });
    facts.status = statusOf(facts, readAt);
    if (item.image) {
      facts.deployDigest = pinnedDigest();
      facts.deployTag = facts.deployDigest ? await versionOfDigest(item.image, facts.deployDigest, { get }) : null;
      // The counts come from the source of the pinned release. A failed count read costs the page
      // its numbers and nothing else, so it never stops the facts above it.
      try {
        const imageTag = pinnedImageTag();
        if (!facts.deployDigest || !imageTag) throw new Error('the deploy workflow pins no release this reader can name');
        facts.counts = await readGlassopsCounts(
          { repo: repoOf(item), image: item.image, imageTag, digest: facts.deployDigest },
          { get, token }
        );
      } catch (error) {
        log(`The ${item.key} counts could not be read, so the page shows its wording without numbers: ${error.message}`);
      }
    }
    products[item.key] = facts;
  }
  return { readAt, stale: false, products };
}

/**
 * An earlier copy, held to the same shapes as a fresh read and cut to the same fields, or null.
 * The status is worked out again, because a copy can outlive the one it was saved with.
 */
export function checkCopy(data, now = new Date()) {
  try {
    const readAt = must(data.readAt, ISO_TIME, 'read date');
    if (Date.parse(readAt) > now.getTime() + DAY) return null;
    const products = {};
    for (const [key, saved] of Object.entries(data.products)) {
      if (!/^[a-z0-9-]{1,60}$/.test(key)) return null;
      if (!Number.isInteger(saved.finalReleases) || saved.finalReleases < 1) return null;
      const facts = {
        tag: must(saved.tag, FINAL_TAG, 'tag'),
        publishedAt: must(saved.publishedAt, ISO_TIME, 'release date'),
        finalReleases: saved.finalReleases,
        archived: saved.archived === true
      };
      facts.status = statusOf(facts, isoNow(now));
      if (saved.deployDigest && saved.deployTag) {
        facts.deployDigest = must(saved.deployDigest, DIGEST, 'digest');
        facts.deployTag = must(saved.deployTag, FINAL_TAG, 'deploy tag');
      }
      // A copy's counts keep the copy's own read date. A set that fails the shape is dropped alone.
      const counts = checkCounts(saved.counts);
      if (counts) facts.counts = counts;
      products[key] = facts;
    }
    return Object.keys(products).length ? { readAt, stale: true, products } : null;
  } catch (error) {
    return null;
  }
}

/**
 * A fresh read, else the newest good copy marked stale. It throws only when every copy is
 * missing, broken or older than MAX_AGE_DAYS.
 */
export async function loadFacts(options = {}) {
  const { get = fetch, now = new Date(), live = LIVE_COPY, seed = FIXTURE_FILE, log = console.log } = options;
  try {
    return await readProductFacts({ ...options, get, now });
  } catch (error) {
    log(`The product facts could not be read from GitHub: ${error.message}`);
  }
  const copies = [];
  try {
    copies.push(checkCopy(await getJson(live, {}, get), now));
  } catch (error) {
    log(`The live site's copy of the product facts could not be read: ${error.message}`);
  }
  try {
    copies.push(checkCopy(JSON.parse(fs.readFileSync(seed, 'utf8')), now));
  } catch (error) {
    log(`The committed copy of the product facts could not be read: ${error.message}`);
  }
  const [newest] = copies.filter(Boolean).sort((a, b) => Date.parse(b.readAt) - Date.parse(a.readAt));
  if (!newest) throw new Error('There are no product facts: GitHub could not be read and no earlier copy is usable.');
  const age = (now.getTime() - Date.parse(newest.readAt)) / DAY;
  if (age > MAX_AGE_DAYS) {
    throw new Error(
      `The newest product facts are from ${newest.readAt}, more than ${MAX_AGE_DAYS} days ago. ` +
        'Fix the GitHub read, or run node build/product-facts.mjs --write-fixtures and commit the result.'
    );
  }
  log(`Using the product facts read at ${newest.readAt}.`);
  return newest;
}

/** The committed copy as it stands for a sample build, else the facts loadFacts settles on. */
export async function factsForBuild({ sample = false, ...options } = {}) {
  if (sample || process.env.PRODUCT_FACTS) return JSON.parse(fs.readFileSync(FIXTURE_FILE, 'utf8'));
  return loadFacts(options);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (!process.argv.includes('--write-fixtures')) throw new Error('Run with --write-fixtures.');
  const facts = await readProductFacts();
  fs.writeFileSync(FIXTURE_FILE, `${JSON.stringify(facts, null, 2)}\n`);
  console.log(JSON.stringify(facts, null, 2));
}
